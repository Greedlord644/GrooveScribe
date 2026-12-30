import {describe, it, expect} from 'vitest';
import {protectMenuSelection} from '../js/menu_selection_guard.js';

function setup() {
  const handlers = {};
  const field = {}, outside = {}, inside = {};
  let open = true;
  const doc = {addEventListener(type, handler, capture) {
    expect(capture).toBe(true);
    handlers[type] = handler;
  }};
  const menu = {contains: target => target === field || target === inside};
  protectMenuSelection(menu, () => open, doc);
  function click(target, detail = 1) {
    const event = {target, detail, prevented:false, stopped:false,
      preventDefault(){this.prevented=true;}, stopPropagation(){this.stopped=true;}};
    handlers.click(event);
    return [event.prevented,event.stopped];
  }
  return {field, outside, inside, click,
    down:target=>handlers.pointerdown({target}), cancel:()=>handlers.pointercancel(),
    close:()=>{open=false;}};
}

describe('personal groove popup selection', () => {
  it('does not close when selecting text from an input and releasing outside the menu', () => {
    const qa=setup();
    qa.down(qa.field);
    expect(qa.click(qa.outside)).toEqual([true,true]);
  });
  it('permits a real outside click after a drag', () => {
    const qa=setup();
    qa.down(qa.field);
    expect(qa.click(qa.outside)).toEqual([true,true]);
    qa.down(qa.outside);
    expect(qa.click(qa.outside)).toEqual([false,false]);
  });
  it('does not intercept normal interactions inside, keyboard clicks, or other menus', () => {
    const qa=setup();
    qa.down(qa.field);
    expect(qa.click(qa.inside)).toEqual([false,false]);
    qa.down(qa.field);
    expect(qa.click(qa.outside,0)).toEqual([false,false]);
    qa.down(qa.field);
    qa.cancel();
    expect(qa.click(qa.outside)).toEqual([false,false]);
    qa.down(qa.field);
    qa.close();
    expect(qa.click(qa.outside)).toEqual([false,false]);
  });
});
