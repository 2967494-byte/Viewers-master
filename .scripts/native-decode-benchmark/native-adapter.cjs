const {spawn}=require('node:child_process');
module.exports=async function createNative(executable,threads){
  const child=spawn(executable,[String(threads)],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  let pending,encoded,result,parts=[],received=0,expected=40,errors='';
  const fail=e=>{if(pending){clearTimeout(pending.timer);pending.reject(e);pending=null;}};
  child.stderr.on('data',b=>errors=(errors+b.toString()).slice(-2000));
  child.on('error',fail);child.stdin.on('error',fail);child.on('exit',code=>fail(Error('Native decoder exited '+code+': '+errors)));
  child.stdout.on('data',b=>{
    parts.push(b);received+=b.length;
    if(expected===40&&received>=40){const all=Buffer.concat(parts,received);expected=40+all.readUInt32LE(16);parts=[all];}
    if(received===expected&&pending){const bytes=Buffer.concat(parts,received);result={width:bytes.readUInt32LE(0),height:bytes.readUInt32LE(4),bitsPerSample:bytes.readUInt32LE(8),isSigned:!!bytes.readUInt32LE(12),componentCount:1,raw:bytes.subarray(40),nativeMs:bytes.readDoubleLE(24),nativePeakRSS:Number(bytes.readBigUInt64LE(32))};const p=pending;pending=null;clearTimeout(p.timer);p.resolve();}
    else if(received>expected)fail(Error('Invalid native response'));
  });
  return {
    pid:child.pid,
    getEncodedBuffer(n){encoded=Buffer.allocUnsafe(n);return encoded;},
    decode(){parts=[];received=0;expected=40;return new Promise((resolve,reject)=>{pending={resolve,reject,timer:setTimeout(()=>{fail(Error('Native decode timed out'));child.kill();},30000)};const header=Buffer.alloc(4);header.writeUInt32LE(encoded.length);child.stdin.write(header);child.stdin.write(encoded);});},
    getFrameInfo(){return result;},getDecodedBuffer(){return result.raw;},
    async delete(){child.stdin.end();if(child.exitCode===null)await new Promise(resolve=>child.once('exit',resolve));}
  };
};
