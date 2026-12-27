'use strict';
const fs=require('node:fs/promises');
const {minify}=require('terser');
async function build(){
  const dir='build/bliss-renderer';
  await fs.rm(dir,{recursive:true,force:true});
  await fs.mkdir(dir,{recursive:true});
  for (const file of await fs.readdir('renderer')) {
    if (!/\.(m?js|css|html|svg|png)$/.test(file)) continue;
    if (!/\.m?js$/.test(file)) {
      await fs.copyFile('renderer/'+file,dir+'/'+file);
      continue;
    }
    const {code}=await minify(await fs.readFile('renderer/'+file,'utf8'),{
      module:!['locked.js','blocked.js'].includes(file),compress:false,mangle:true
    });
    await fs.writeFile(dir+'/'+file,code);
  }
}
build().catch(e=>{console.error(e);process.exitCode=1;});
