import {describe,it,expect} from 'vitest';
import {parseGrooveLink,parseGrooveQuery,resolveGrooveLink,nextImportName} from '../js/groove_import.js';
import {getGrooveDataFromUrlString,getUrlStringFromGrooveData,getQueryStringFromGrooveData} from '../js/urlSerialization.js';
import {constant_ABC_HH_Close,constant_ABC_SN_Flam,constant_ABC_SN_Drag,constant_ABC_STICK_L,constant_ABC_STICK_BOTH} from '../js/constants.js';
const query='?TimeSig=3/4&Div=16&Tempo=145&Measures=2&MetronomeFreq=8&Swing=17&Title=Test%20%2B%20Fill&Author=My%20Band&Comments=Play%20softly&H=|+xxx--------|------------|&S=|f---d-------|------------|&K=|o-----------|------------|&T1=|--o---------|------------|&T4=|------------|---------o--|&Stickings=|l-b---------|------------|';

describe('portable share and import',()=>{
  it('retains decimal native tempos in imported, saved and shared groove URLs',()=>{
    const result=parseGrooveQuery(query.replace('Tempo=145','Tempo=72.5'));
    expect(result.tempo).toBe(72.5);
    expect(getGrooveDataFromUrlString(result.query).tempo).toBe(72.5);
    expect(result.query.includes('Tempo=72.5')).toBe(true);
  });
  it('imports all note lanes, text, meter, BPM, sticking and legacy literal plus signs',()=>{
    const result=parseGrooveLink('https://www.mikeslessons.com/groove/'+query);
    const data=getGrooveDataFromUrlString(result.query);
    expect(result.title).toBe('Test + Fill');expect(data.author).toBe('My Band');
    expect(data.comments).toBe('Play softly');expect(data.tempo).toBe(145);
    expect(data.numBeats).toBe(3);expect(data.noteValue).toBe(4);
    expect(data.numberOfMeasures).toBe(2);expect(data.metronomeFrequency).toBe(8);expect(data.swingPercent).toBe(17);
    expect(data.hh_array[0]).toBe(constant_ABC_HH_Close);
    expect(data.snare_array[0]).toBe(constant_ABC_SN_Flam);
    expect(data.snare_array[4]).toBe(constant_ABC_SN_Drag);
    expect(data.sticking_array[0]).toBe(constant_ABC_STICK_L);
    expect(data.sticking_array[2]).toBe(constant_ABC_STICK_BOTH);
    expect(data.toms_array[0][2]!==false).toBe(true);
    expect(data.toms_array[3][21]!==false).toBe(true);
    expect(parseGrooveQuery(result.query).query).toBe(result.query);
  });
  it('accepts encoded bar separators, encoded meter, mixed case and own URLs',()=>{
    const first=parseGrooveLink('https://www.mikeslessons.com/groove/'+query);
    const alternate=query.replace('TimeSig=3/4','timesig=3%2F4').replaceAll('|','%7C').replace('H=%7C+','h=%7C%2B');
    expect(parseGrooveLink('https://greedlord644.github.io/GrooveScribe/index.html'+alternate).query).toBe(first.query);
    expect(parseGrooveLink(query).query).toBe(first.query);
  });
  it('does not interpret missing, malformed, dangerous or unsupported URLs as default grooves',()=>{
    for(const input of ['https://www.mikeslessons.com/groove/','javascript:alert(1)','https://example.com/?Tempo=145',
      '?Div=0&S=|o|','?Measures=11&S=|o|','?TimeSig=5/7&S=|o|','?Div=16&S=|INVALID|','?Title=%0Aunsafe&S=|o|','?T2=|o|']) {
      expect(()=>parseGrooveLink(input)).toThrow();
    }
  });
  it('recognizes short links and long-form nested share links',()=>{
    const short='https://gscribe.com/share/Example123';
    expect(parseGrooveLink(short)).toEqual({kind:'short',url:short});
    expect(parseGrooveLink('https://gscribe.com/share?link='+encodeURIComponent('https://www.mikeslessons.com/groove/'+query)).query).toBe(parseGrooveLink(query).query);
  });
  it('uses the deployed resolver for short links without cookies and bypasses it for full links',async()=>{
    const short='https://gscribe.com/share/Example123';
    const target='https://www.mikeslessons.com/groove/'+query;
    let calls=0;
    const fetcher=async(url,options)=>{
      calls++;
      expect(url).toBe('https://groovescribe-link-resolver.pages.dev/resolve');
      expect(options.method).toBe('POST');
      expect(options.credentials).toBe('omit');
      expect(JSON.parse(options.body)).toEqual({url:short});
      return {ok:true,json:async()=>({url:target})};
    };
    const frameResolver=async()=>{throw Error('not needed');};
    const result=await resolveGrooveLink(short,{fetcher,frameResolver});
    expect(result.query).toBe(parseGrooveLink(query).query);
    expect(result.title).toBe('Test + Fill');expect(result.tempo).toBe(145);
    expect(calls).toBe(1);
    expect((await resolveGrooveLink(target,{fetcher,frameResolver})).query).toBe(result.query);
    expect(calls).toBe(1);
  });
  it('resolves short links by redirect, falls back to the same-origin frame and reports inaccessible links',async()=>{
    const short='https://gscribe.com/share/Example123';
    const target='https://greedlord644.github.io/GrooveScribe/index.html'+query;
    const serverResolver=async()=>{throw Error('resolver unavailable');};
    const direct=await resolveGrooveLink(short,{serverResolver,fetcher:async()=>({ok:true,url:target}),frameResolver:async()=>{throw Error('not needed');}});
    expect(direct.query).toBe(parseGrooveLink(query).query);
    const frame=await resolveGrooveLink(short,{serverResolver,fetcher:async()=>{throw Error('CORS');},frameResolver:async()=>parseGrooveLink(target)});
    expect(frame.query).toBe(direct.query);
    let error;
    try{await resolveGrooveLink(short,{serverResolver,fetcher:async()=>{throw Error('CORS');},frameResolver:async()=>{throw Error('cross-origin');}});}
    catch(e){error=e;}
    expect(error.shortURL).toBe(short);
    expect(error.message.includes('full address')).toBe(true);
  });
  it('makes duplicates easy to identify and never overwrites a name',()=>{
    expect(nextImportName('Fill',[{name:'fill'},{name:'Fill (2)'}])).toBe('Fill (3)');
    expect(nextImportName('',[])).toBe('Imported groove');
  });
  it('generates direct and embedded links to the current project rather than the original service',()=>{
    const old=globalThis.window;
    try {
      globalThis.window={location:{href:'https://greedlord644.github.io/GrooveScribe/index.html?Old=1#anchor'}};
      const data=getGrooveDataFromUrlString(query,{viewMode:false});
      const canonical=getQueryStringFromGrooveData(data);
      expect(getUrlStringFromGrooveData(data)).toBe('https://greedlord644.github.io/GrooveScribe/index.html'+canonical);
      expect(getUrlStringFromGrooveData(data,'display')).toBe('https://greedlord644.github.io/GrooveScribe/GrooveEmbed.html'+canonical);
      globalThis.window={location:{href:'https://greedlord644.github.io/GrooveScribe/GrooveEmbed.html?Old=1'}};
      expect(getUrlStringFromGrooveData(data,'fullGrooveScribe')).toBe('https://greedlord644.github.io/GrooveScribe/index.html'+canonical);
    } finally {if(old===undefined)delete globalThis.window;else globalThis.window=old;}
  });
});
