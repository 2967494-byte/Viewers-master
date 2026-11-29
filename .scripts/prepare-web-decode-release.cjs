const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),stage=path.join(repo,'tmp/release-web-20261120/source'),release=path.join(repo,'tmp/release-web-decode-20261121');
const files=[
 'extensions/cornerstone/src/initWADOImageLoader.js',
 'platform/core/src/constants/orbitalDecodeBudget.ts',
 'platform/core/src/constants/orbitalDecodeBudget.test.ts',
 'platform/app/src/utils/boundedImageTasks.ts',
 'platform/app/src/utils/boundedImageTasks.test.ts',
 'platform/app/src/utils/orbitalS3ImageLoader.ts',
 'platform/app/src/utils/orbitalS3ImageLoader.test.ts',
 'docs/specs/web-source-memory-2026-11-20.md',
];
fs.mkdirSync(release,{recursive:true});
for(const rel of files){const dest=path.join(stage,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(repo,rel),dest);}
fs.writeFileSync(path.join(release,'source-files.json'),JSON.stringify(files,null,2));
const deploy=fs.readFileSync(path.join(repo,'tmp/release-web-20261120/deploy.py'),'utf8');
assert(deploy.includes('-web-load-optimization'));fs.writeFileSync(path.join(release,'deploy.py'),deploy.replace('-web-load-optimization','-web-decode-budget'));
console.log(JSON.stringify({stage,release,files:files.length}));
