const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const postcss=require('postcss');
const ts=require('typescript');

const file='src/styles/home-v2.css';
const palettes={
 '.home-v2':{
  '--home-tag-update-bg':'#eeedfe','--home-tag-update-text':'#534ab7',
  '--home-tag-release-bg':'#faeeda','--home-tag-release-text':'#854f0b',
 },
 '.home-v2:is(.dark *)':{
  '--home-tag-update-bg':'rgba(175,169,236,.16)','--home-tag-update-text':'#c7c2f5',
  '--home-tag-release-bg':'rgba(250,199,117,.16)','--home-tag-release-text':'#fac775',
 },
};
const normalize=value=>value.replace(/\s+/g,'').toLowerCase();
const paint=/^(?:color|background(?:-color)?|(?:border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?|outline)(?:-color)?|box-shadow|text-shadow|fill|stroke|text-decoration-color|caret-color|accent-color)$/;
const paintWords=new Set('none solid dashed dotted double hidden groove ridge inset outset transparent currentcolor inherit initial unset revert revert-layer color-mix in srgb srgb-linear oklab oklch lab lch hsl hwb xyz xyz-d50 xyz-d65 longer shorter increasing decreasing hue calc min max clamp linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient to top right bottom left center circle ellipse closest-side closest-corner farthest-side farthest-corner at from deg turn rad px rem em vw vh svh dvh'.split(' '));

function assertScope(source){
 const css=postcss.parse(source);
 css.walkAtRules(rule=>{
  if(rule.name==='font-face'){
   assert.equal(rule.params,'');
   assert.equal(rule.nodes.length,5);
   const declarations={};
   for(const node of rule.nodes){assert.equal(node.type,'decl');assert.equal(Object.hasOwn(declarations,node.prop),false);declarations[node.prop]=node.value;}
   assert.deepEqual(declarations,{
    'font-family': "'JetBrains Mono Hero'",
    src: "url('../assets/fonts/JetBrainsMono-Bold.woff2') format('woff2')",
    'font-weight':'700','font-style':'normal','font-display':'swap',
   });
  }else assert.ok(['media','supports','container'].includes(rule.name),`Global at-rule: @${rule.name}`);
 });
 css.walkRules(rule=>{
  for(const selector of postcss.list.comma(rule.selector)){
   assert.doesNotMatch(selector,/:root\b/,selector);
   assert.match(selector,/^\.home-v2(?=[\s:.#>[\]]|$)/,`Unscoped selector: ${selector}`);
   assert.doesNotMatch(selector,/^\.home-v2(?:\:[\w-]+(?:\([^)]*\))?)*\s*[+~]/,`Selector escapes the homepage: ${selector}`);
  }
 });
 css.walkDecls(decl=>{
  const where=`${decl.source.start.line}: ${decl.toString()}`;
  assert.equal(Boolean(decl.important),false,where);
  if(decl.prop.startsWith('--')){
   assert.match(decl.prop,/^--home-[\w-]+$/,where);
   assert.ok(Object.hasOwn(palettes,decl.parent.selector),`Variables belong on the homepage root: ${where}`);
  }
  const palette=palettes[decl.parent.selector];
  if(palette&&Object.hasOwn(palette,decl.prop)){
   assert.equal(normalize(decl.value),normalize(palette[decl.prop]),where);
   return;
  }
  assert.doesNotMatch(decl.value,/#(?:[\da-f]{3,8})\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\s*\(/i,`Only activity type tokens introduce colors: ${where}`);
  if(paint.test(decl.prop)||decl.prop.startsWith('--home-')){
   const value=decl.value.replace(/var\(\s*--[\w-]+\s*\)/g,'');
   for(const word of value.match(/[a-z][a-z-]*/gi)||[])assert.ok(paintWords.has(word.toLowerCase()),`Use existing color variables: ${where} (${word})`);
  }
 });
 return css;
}

test('homepage stylesheet is opt-in, including media rules, dark mode and local variables',()=>{
 const css=assertScope(fs.readFileSync(file,'utf8'));
 for(const [selector,palette] of Object.entries(palettes)){
  const values={};
  css.walkRules(selector,rule=>rule.walkDecls(decl=>{values[decl.prop]=normalize(decl.value);}));
  for(const [name,value] of Object.entries(palette))assert.equal(values[name],normalize(value),`${selector} ${name}`);
 }
});

test('scope guard rejects leaked selectors, shared tokens and hard-coded neutral colors',()=>{
 for(const source of [
  '.home-v2, body {color:var(--foreground)}',
  '.home-v2 + .other-page {color:var(--foreground)}',
  '@media(max-width:760px){.dark .home-v2{color:var(--foreground)}}',
  ':root{--home-fill:var(--muted)}',
  '.home-v2{--background:var(--muted)}',
  '.home-v2 .child{--home-fill:var(--muted)}',
  '.home-v2{color:#666}',
  '.home-v2{background:color-mix(in srgb,var(--background),white)}',
  '.home-v2{--home-fill:gray}',
  '.home-v2{border:1px solid rgb(0 0 0 / .1)}',
  '@import "./theme.css";',
  "@font-face{font-family:'Global';src:url(https://example.com/font.woff2)}",
 ])assert.throws(()=>assertScope(source),source);
 assert.doesNotThrow(()=>assertScope('.home-v2{--home-fill:color-mix(in srgb,var(--foreground) 4%,var(--background));color:var(--foreground);border:1px solid var(--border)}@media(max-width:760px){.home-v2 .child{background:var(--home-fill)}}'));
});

test('the local licensed Bold face is only applied to the homepage headline',()=>{
 const css=assertScope(fs.readFileSync(file,'utf8'));
 let faces=0,uses=0;
 css.walkAtRules('font-face',()=>faces++);
 css.walkDecls('font-family',decl=>{
  if(decl.parent.type==='atrule')return;
  assert.equal(decl.parent.selector,'.home-v2 .home-hero h1');
  assert.match(decl.value,/^'JetBrains Mono Hero',/);
  uses++;
 });
 assert.equal(faces,1);assert.equal(uses,1);
 assert.equal(fs.readFileSync('src/assets/fonts/JetBrainsMono-Bold.woff2').subarray(0,4).toString(),'wOF2');
 assert.match(fs.readFileSync('src/assets/fonts/JetBrainsMono-OFL.txt','utf8'),/SIL OPEN FONT LICENSE/);
 assert.equal(fs.readFileSync('public/licenses/JetBrainsMono-OFL.txt','utf8'),fs.readFileSync('src/assets/fonts/JetBrainsMono-OFL.txt','utf8'));
});

test('only HomePage imports the new stylesheet, with no replacement global stylesheet',()=>{
 for(const name of fs.readdirSync('src/app/pages').filter(name=>name.endsWith('.tsx'))){
  const path='src/app/pages/'+name;
  const parsed=ts.createSourceFile(path,fs.readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const imports=parsed.statements.filter(ts.isImportDeclaration).map(node=>node.moduleSpecifier.text).filter(value=>value.endsWith('.css'));
  if(name==='HomePage.tsx')assert.deepEqual(imports,['../../styles/home-v2.css']);
  else assert.equal(imports.some(value=>value.endsWith('/home-v2.css')),false,path);
 }
});

test('shared shell, content components and theme retain approved bilingual navigation and subscription feedback baselines',()=>{
 // Approved bilingual navigation and subscription notice alignment/feedback; other shared styles retain their pins.
 // Canonical LF blobs work on Windows and in shallow CI without historical commits.
 const pins={
  'src/styles/theme.css':'b9fda97bdfd03ede21c72edb3d1d0c1c0a5da68a',
  'src/styles/globals.css':'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
  'src/styles/editorial.css':'5f7d5a7d3caaa61dbc9e04806d0cb7398e940596', // Centered subscription form wraps on narrow screens.
  'src/styles/project-card.css':'08306a6737ea3bbf30b5792d54fe0c43a12421b7',
  'src/app/components/Header.tsx':'6b50487b7b3d8c270c364021849e7fad50b5fa5c', // Global navigation intent replaces per-link preload handlers.
  'src/app/components/SiteFooter.tsx':'9fe297c0ebc5d3a9d58d187d2385e6f4efdab1df', // Seasonal greeting lives in footer navigation.
  'src/app/components/ContentUI.tsx':'c4d8a9ce30d048e1f2b8ca152a1fa2adf0914f11', // Public snapshots and reconnect recovery for failed reads.
  // Pass cover presence in navigation state without changing rendered card markup.
  'src/app/components/BlogCard.tsx':'80b4dffc40cdc862ad391f9b4a4fe87f9d0baca7',
  'src/app/components/ProjectCard.tsx':'715f48daa905fc93832529f9d2f423c349e1e931', // Card uses a thumbnail of the official icon.
  'src/app/context/ThemeContext.tsx':'932fb812fd54cfdbbe367c89771120c7db6cd193',
 };
 for(const [path,pin] of Object.entries(pins)){
  let source=fs.readFileSync(path,'utf8').replace(/\r\n/g,'\n');
  // Approved article loading slot and published-only prefetch integration are pinned above; the source-return entry stays independently allowed.
  if(path==='src/app/components/ContentUI.tsx')source=source.replace("import { SiteBack } from './SiteBack';\n",'').replace('      <SiteBack />\n','');
  const bytes=Buffer.from(source);
  assert.equal(crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'),pin,path);
 }
});
