import { getOrbitalDecodeBudget, getOrbitalCpuDecodeBudget } from './orbitalDecodeBudget';

it('uses one decoder on low-memory or low-thread devices, leaving bounded download look-ahead', () => {
  expect(getOrbitalDecodeBudget({deviceMemory:4,hardwareConcurrency:16},3)).toEqual({decoders:1,pipelines:2,constrained:true});
  expect(getOrbitalDecodeBudget({deviceMemory:8,hardwareConcurrency:2},3).decoders).toBe(1);
  expect(getOrbitalDecodeBudget({hardwareConcurrency:4}).decoders).toBe(1);
});
it('caps ordinary and unknown devices at two workers and honors a lower application cap', () => {
  expect(getOrbitalDecodeBudget({deviceMemory:8,hardwareConcurrency:16},3)).toEqual({decoders:2,pipelines:4,constrained:false});
  expect(getOrbitalDecodeBudget({},3).decoders).toBe(2);
  expect(getOrbitalDecodeBudget({hardwareConcurrency:16},1).decoders).toBe(1);
  expect(getOrbitalDecodeBudget({hardwareConcurrency:1},3).decoders).toBe(1);
  expect(getOrbitalDecodeBudget({hardwareConcurrency:NaN},NaN).decoders).toBe(2);
});
it('decouples CPU-mode S3 fetches and enables 2-3 decoders based on device class', () => {
  expect(getOrbitalCpuDecodeBudget({deviceMemory:4,hardwareConcurrency:2})).toEqual({decoders:2,fetches:6,pipelines:6,constrained:false});
  expect(getOrbitalCpuDecodeBudget({deviceMemory:2,hardwareConcurrency:4})).toEqual({decoders:1,fetches:3,pipelines:3,constrained:true});
  expect(getOrbitalCpuDecodeBudget({deviceMemory:4,hardwareConcurrency:1})).toEqual({decoders:1,fetches:6,pipelines:6,constrained:false});
  expect(getOrbitalCpuDecodeBudget({deviceMemory:8,hardwareConcurrency:8},3)).toEqual({decoders:3,fetches:6,pipelines:6,constrained:false});
  expect(getOrbitalCpuDecodeBudget({deviceMemory:8,hardwareConcurrency:16},1)).toEqual({decoders:1,fetches:6,pipelines:6,constrained:false});
});
