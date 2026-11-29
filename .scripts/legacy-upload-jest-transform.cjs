const base = require(require.resolve('babel-jest',{paths:[require.resolve('jest-config')]})).createTransformer({rootMode:'upward'});
const loader = require('./legacy-rendering-loader.cjs');
module.exports = {
  process(source, resourcePath, options) {
    const patched = loader.call({resourcePath,getOptions:()=>({hardwareFirst:true,uploadBatching:true})},source);
    return base.process(patched,resourcePath,options);
  },
};
