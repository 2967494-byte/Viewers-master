const assert=require('node:assert/strict');
const {planeDisplayProperties}=require('../shared/volume/cornerstonePlaneAdapter.cjs');
const image={windowCenter:500,windowWidth:3000};
for(const range of [null,undefined,{lower:NaN,upper:500},{lower:8,upper:3}]){
  const source={voiRange:range,invert:true,sharpening:2};
  assert.deepEqual(planeDisplayProperties(source,image),{voiRange:{lower:-1000,upper:2000},invert:true,sharpening:2});
  assert.equal(source.voiRange,range,'do not mutate viewport state');
}
const range={lower:-700,upper:900};
const saved=planeDisplayProperties({voiRange:range},image);
assert.deepEqual(saved.voiRange,range);assert.notEqual(saved.voiRange,range);
assert.deepEqual(planeDisplayProperties({voiRange:null,invert:false},{}),{invert:false});
console.log('PASS: missing/reset/invalid VOI recovers safely; valid user contrast and other properties preserved');
