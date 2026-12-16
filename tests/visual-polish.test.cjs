const fs=require('fs'); const assert=require('assert');
const css=fs.readFileSync('css/style.css','utf8'); const html=fs.readFileSync('index.html','utf8');
for (const s of ['--polish-radius','font-variant-numeric: tabular-nums','touch-action: manipulation','@media (max-width: 767px)','env(safe-area-inset-left']) assert(css.includes(s),s);
assert(html.includes('20261216_polish1'));
console.log('visual-polish ok');
