import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const css=readFileSync(new URL("../desktop/topic-sidebar.css",import.meta.url),"utf8");
const color=hex=>[1,3,5].map(i=>Number.parseInt(hex.slice(i,i+2),16));
function luminance(rgb) {
  const [r,g,b]=rgb.map(n=>n/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*r+.7152*g+.0722*b;
}

test("Working and Settled keep a distinct shape, count and keyboard focus in both themes",()=>{
  for(const id of ["working","settled"]) {
    const button='button[data-sidebar-row="shelf:'+id+'"]';
    for(const suffix of ["::before"," > span:last-of-type",":focus-visible"]) assert.ok(css.includes(button+suffix));
    const blocks=css.split('[data-testid="sidebar-'+id+'-header"] {').slice(1).map(p=>p.split("}")[0]);
    assert.equal(blocks.length,2);
    for(const block of blocks) {
      const fg=color(block.match(/--topic-shelf-fg:\s*(#[0-9a-f]{6})/i)[1]);
      const bg=color(block.match(/--topic-shelf-bg:\s*(#[0-9a-f]{6})/i)[1]);
      // Hover and count tints stack over the same section background.
      for(const tint of [0,.07,.11,1-(1-.07)*(1-.11)]) {
        const mixed=fg.map((n,i)=>Math.round(n*tint+bg[i]*(1-tint)));
        const a=luminance(fg),b=luminance(mixed);
        assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,id+" contrast with tint "+tint);
      }
    }
  }
  assert.equal(new Set([...css.matchAll(/--topic-shelf-icon:\s*([^;]+)/g)].map(m=>m[1])).size,2);
  assert.doesNotMatch(css,/shelf:snoozed|@keyframes|animation:|pointer-events:|content:\s*["'][^"']/);
});
