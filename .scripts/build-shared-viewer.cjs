// Isolated build of the normal desktop UI with opt-in prepared-volume support.
const path=require('node:path');
const repo=path.resolve(__dirname,'..');
process.env.NODE_ENV='production';process.env.PUBLIC_URL='/3dviewer/';process.env.APP_CONFIG='config/standalone.js';
process.chdir(path.join(repo,'platform/app'));
const webpack=require(path.join(repo,'node_modules/webpack'));
const CopyPlugin=require(path.join(repo,'node_modules/copy-webpack-plugin'));
const config=require(path.join(repo,'platform/app/.webpack/webpack.pwa.js'))({}, {mode:'production'});
const original=path.join(repo,'platform/app/dist');
const output=path.join(repo,'tmp/windows-shared-volume-ui/viewer-dist');
config.output.path=output;
// Development UI integration runs can omit minification; never an installer.
if(process.env.ORBITAL_SHARED_FAST==='1')config.optimization={...config.optimization,minimize:false};
config.plugins=config.plugins.map(plugin=>{
  if(plugin.constructor.name!=='CopyPlugin')return plugin;
  return new CopyPlugin({patterns:plugin.patterns.map(pattern=>typeof pattern.to==='string'&&path.resolve(pattern.to).startsWith(original)?
    {...pattern,to:path.join(output,path.relative(original,path.resolve(pattern.to)))}:pattern)});
});
// Keep the validated legacy hardware and prepared-source cleanup adjustments.
config.module.rules.unshift({test:/(?:orbitalGpuProfile\.ts|adaptiveVolumeTexture\.ts|orbitalS3ImageLoader\.ts|vtkStreamingOpenGLTexture\.js)$/,
  enforce:'pre',use:[{loader:path.join(__dirname,'legacy-rendering-loader.cjs'),options:{hardwareFirst:true,uploadBatching:true,preparedCache:true}}]});
webpack(config,(error,stats)=>{
  if(error||stats.hasErrors()){console.error(error||stats.toString({all:false,errors:true}));process.exitCode=1;}
  else console.log(stats.toString({all:false,hash:true,timings:true,errors:true,warnings:true}));
});
