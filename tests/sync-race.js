const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const code = fs.readFileSync('web/app.js', 'utf8');
let resolveFetch;
const ctx = { console, Date, JSON, setTimeout, clearTimeout, AbortController,
  localStorage: {getItem(){return null}, setItem(){}},
  document: {getElementById(){return {className:'', textContent:''}}, addEventListener(){}},
  window: {addEventListener(){}},
  fetch: () => new Promise(resolve => {resolveFetch = resolve}) };
vm.createContext(ctx);
vm.runInContext(code.replace(/init\(\);\s*$/, ''), ctx);
vm.runInContext('render = () => {}; state.server = "http://test"; state.items = [];', ctx);
(async () => {
  const flight = vm.runInContext('sync()', ctx);
  vm.runInContext('queueChange({id:"new", name:"New", date:"01-01", updatedAt:1}); state.items.push({id:"new", name:"New", date:"01-01", updatedAt:1});', ctx);
  resolveFetch({ok:true, json:async()=>({birthdays:[],rev:1})});
  await flight;
  assert.strictEqual(vm.runInContext('state.pending.changes.length', ctx), 1, 'in-flight edit must remain queued');
  assert.strictEqual(vm.runInContext('state.items.length', ctx), 1, 'in-flight edit must remain visible');
  console.log('sync race regression passed');
})().catch(e => { console.error(e); process.exitCode=1; });
