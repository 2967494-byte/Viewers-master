import {CpuPreparationDiagnostics} from './orbitalCpuPreparation';
let now=0;
beforeEach(()=>{now=0;localStorage.clear();jest.spyOn(performance,'now').mockImplementation(()=>now);});
afterEach(()=>jest.restoreAllMocks());
it('estimates only after enough progress, and stops guessing after a stall',()=>{
 const d=new CpuPreparationDiagnostics();d.setup(100,1536,2);expect(d.etaSeconds()).toBeNull();
 for(let i=0;i<10;i++){now+=500;d.completed(i+1,100);}expect(d.etaSeconds()).toBe(45);
 now+=11000;expect(d.etaSeconds()).toBeNull();
});
it('keeps the first error and bounds safe diagnostic metadata',()=>{
 const d=new CpuPreparationDiagnostics();d.setup(100,1536,2);d.fail(Error('private URL'),'decode');d.fail(Error('later'),'fetch');d.stage('fetch');
 for(let i=0;i<100;i++)d.event('decode',i,100,12);
 const s=d.snapshot();expect(s.errorCode).toBe('decode');expect(s.failures).toBe(1);expect(s.phase).toBe('error');expect(s.recent).toHaveLength(16);
 expect(JSON.stringify(s)).not.toContain('private');expect(localStorage.getItem('orbital:cpu-preparation:last:v1')).not.toContain('private');
});
it('continues when optional checkpoint storage fails',()=>{
 jest.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('blocked');});const d=new CpuPreparationDiagnostics();d.setup(2,1536,2);d.completed(1,32);d.ready();expect(d.snapshot().state).toBe('ready');
});

it('keeps preparation duration fixed after ready',()=>{const d=new CpuPreparationDiagnostics();now=5000;d.ready();now=25000;expect(d.snapshot().elapsedMs).toBe(5000);});
