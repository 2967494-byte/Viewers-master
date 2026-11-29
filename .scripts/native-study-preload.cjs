const {contextBridge,ipcRenderer}=require('electron');
// No filesystem paths or general IPC are exposed to the page. The main process
// owns the folder picker and validates the requesting frame's loopback origin.
contextBridge.exposeInMainWorld('orbitalNativeStudy',Object.freeze({
  openFolder:()=>ipcRenderer.invoke('orbital-native-study:open-folder'),
}));
