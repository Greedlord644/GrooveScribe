import {describe,it,expect} from 'vitest';
import {installCheckboxLabels} from '../js/checkbox_labels.js';

function setup() {
  let listener;
  installCheckboxLabels({addEventListener(type, fn, capture) {
    expect(type).toBe('mousedown');
    expect(capture).toBe(true);
    listener = fn;
  }});
  return ({type='checkbox',disabled=false,button=0,interactive=false,hasLabel=true}={}) => {
    const control = {type,disabled};
    const label = hasLabel ? {control} : null;
    const target = {closest:s => s === 'label' ? label : interactive ? {} : null};
    const event = {target,button,prevented:false,preventDefault(){this.prevented=true;}};
    listener(event);
    return event.prevented;
  };
}

describe('Checkbox text activation', () => {
  it('keeps focus in the popup for a primary press on a checkbox label', () => {
    expect(setup()()).toBe(true);
  });
  it('leaves direct input clicks, ordinary text selection, disabled controls and other mouse buttons alone', () => {
    const press=setup();
    expect(press({interactive:true})).toBe(false);
    expect(press({hasLabel:false})).toBe(false);
    expect(press({type:'text'})).toBe(false);
    expect(press({disabled:true})).toBe(false);
    expect(press({button:2})).toBe(false);
  });
});
