const path = require('node:path');
const repo = path.resolve(__dirname, '..');
process.env.NODE_ENV = 'production';
process.env.PUBLIC_URL = '/3dviewer/';
process.env.APP_CONFIG = 'config/standalone.js';
process.chdir(path.join(repo,'platform/app'));
const webpack = require(path.join(repo,'node_modules/webpack'));
const CopyPlugin = require(path.join(repo,'node_modules/copy-webpack-plugin'));
const config = require(path.join(repo,'platform/app/.webpack/webpack.pwa.js'))({}, {mode:'production'});
const previous = path.join(repo,'platform/app/dist');
const diagnostic = !process.argv.includes('--software-experiment');
const preparedCache = process.argv.includes('--prepared-cache');
const uploadBatching = process.argv.includes('--upload-batching') || preparedCache;
const output = path.join(repo, preparedCache ? 'tmp/windows-legacy-diagnostic-prepared-20261119/viewer-dist' : uploadBatching ? 'tmp/windows-legacy-diagnostic-upload-20261119/viewer-dist' : diagnostic ? 'tmp/windows-legacy-diagnostic-20261119/viewer-dist' : 'tmp/windows-legacy-desktop-20261119/viewer-dist');
config.output.path = output;
// Copy plugins contain explicit absolute destinations. Relocate every one before
// compilation so the Windows 10+/web distribution cannot be overwritten.
config.plugins = config.plugins.map(plugin => {
  if (plugin.constructor.name !== 'CopyPlugin') return plugin;
  const patterns = plugin.patterns.map(pattern => {
    if (typeof pattern.to === 'string' && path.resolve(pattern.to).startsWith(previous)) {
      return {...pattern,to:path.join(output,path.relative(previous,path.resolve(pattern.to)))};
    }
    return pattern;
  });
  return new CopyPlugin({patterns});
});
config.module.rules.unshift({
  test:uploadBatching ? /(?:orbitalGpuProfile\.ts|adaptiveVolumeTexture\.ts|orbitalS3ImageLoader\.ts|vtkStreamingOpenGLTexture\.js)$/ : /orbitalGpuProfile\.ts$/,
  enforce:'pre',
  use:[{loader:path.join(__dirname,'legacy-rendering-loader.cjs'),options:{hardwareFirst:diagnostic,uploadBatching,preparedCache}}],
});
webpack(config,(error,stats)=>{
  if(error || stats.hasErrors()) { console.error(error || stats.toString({all:false,errors:true}));process.exitCode=1; }
  else console.log(stats.toString({all:false,hash:true,timings:true,errors:true,warnings:true}));
});
