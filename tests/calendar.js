const fs = require('fs'), vm = require('vm'), assert = require('assert');
const elements = {};
const context = {console, Date, document: {addEventListener(){}, getElementById(id){return elements[id] ||= {innerHTML:'', classList:{toggle(){}}}}}, window:{}};
vm.createContext(context);
vm.runInContext(fs.readFileSync('web/app.js','utf8'), context);
vm.runInContext(`view = 'calendar'; calendarMonth = new Date(2027, 0, 1); state.items = [{id:'a',name:'Alice',date:'01-05',groups:[]},{id:'b',name:'Bob',date:'01-05',groups:[]}]; render();`, context);
assert.strictEqual((elements.calendar.innerHTML.match(/data-open-month=/g)||[]).length, 12, 'annual view must contain twelve months');
assert.match(elements.calendar.innerHTML, /birthday-badge[^>]*>A<.*birthday-badge[^>]*>B</, 'shared date must show separate initials');
console.log('calendar regression passed');
