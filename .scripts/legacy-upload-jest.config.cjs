const path = require('node:path');
const base = require('../extensions/cornerstone/jest.config');
module.exports = {
  ...base,
  rootDir:path.resolve(__dirname,'../extensions/cornerstone'),
  transform:{'^.+\\.[jt]sx?$':path.join(__dirname,'legacy-upload-jest-transform.cjs')},
  reporters:['default'],
  cache:false,
};
