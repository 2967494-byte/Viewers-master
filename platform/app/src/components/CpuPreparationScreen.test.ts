import React from 'react';
import {render,act} from '@testing-library/react';
import CpuPreparationScreen from './CpuPreparationScreen';
import {CpuPreparationDiagnostics} from '@ohif/core/src/constants/orbitalCpuPreparation';
it('uses neutral preparation copy during automatic fallback',()=>{
 const ui=render(React.createElement(CpuPreparationScreen,{transition:true}));expect(ui.getByText('Подготовка исследования')).toBeTruthy();expect(ui.queryByRole('alert')).toBeNull();expect(ui.queryByText(/видеокарт/i)).toBeNull();
});
it('shows real progress and a calm actionable failure',()=>{
 const d=new CpuPreparationDiagnostics();d.setup(100,1536,2);const ui=render(React.createElement(CpuPreparationScreen));
 act(()=>{d.completed(1,20);window.dispatchEvent(new Event('orbital:cpu-preparation'));});
 expect(ui.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1');
 act(()=>d.fail(Error('technical private error'),'decode'));
 expect(ui.getByRole('button',{name:'Открыть заново'})).toBeTruthy();expect(ui.queryByText(/technical/)).toBeNull();expect(ui.queryByRole('alert')).toBeNull();
});
