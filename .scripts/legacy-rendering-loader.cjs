// Build-time changes for the isolated legacy software renderer, never the web/Win10 bundle.
module.exports = function (source) {
  const options = this.getOptions?.() || {};
  if (options.preparedCache && this.resourcePath.endsWith('orbitalS3ImageLoader.ts')) {
    source = source.replace(/\r\n/g, '\n');
    const from = '      image.imageId = imageId;';
    if (!source.includes(from)) throw new Error('Prepared image memory patch no longer matches');
    source = `import { releasePreparedImageSource } from ${JSON.stringify(require('node:path').join(__dirname,'legacyPreparedImageMemory.ts'))};\n` + source.replace(from,
      from + '\n      releasePreparedImageSource(image, () => { decoded?.decache?.(); decoded = undefined; removeLocalFile(entry); });');
  }
  if (options.uploadBatching) {
    source = source.replace(/\r\n/g, '\n');
    const helper = JSON.stringify(require('node:path').join(__dirname, 'legacyTextureUploadBatch.ts'));
    const replace = (from, to) => {
      if (!source.includes(from) || source.indexOf(from) !== source.lastIndexOf(from)) throw new Error(`Legacy upload patch no longer matches ${this.resourcePath}: ${from}`);
      source = source.replace(from, to);
    };
    if (this.resourcePath.endsWith('vtkStreamingOpenGLTexture.js')) {
      source = `import { legacyTextureBatch } from ${helper};\n` + source;
      replace('return (publicAPI.hasUpdatedFrames() && updateTextureImagesUsingVoxelManager());',
        'return (publicAPI.hasUpdatedFrames() && legacyTextureBatch(updateTextureImagesUsingVoxelManager));');
    }
    if (this.resourcePath.endsWith('orbitalS3ImageLoader.ts')) {
      source = `import { measureLegacyPreparation } from ${helper};\n` + source;
      replace('const localId = await ensureLocalImageId(key, entry);', "const localId = await measureLegacyPreparation('read', () => ensureLocalImageId(key, entry));");
      replace('const image = await (decoded?.promise || decoded);', "const image = await measureLegacyPreparation<any>('decode', () => Promise.resolve(decoded?.promise || decoded));");
    }
    if (this.resourcePath.endsWith('adaptiveVolumeTexture.ts')) {
      source = `import { checkLegacyUpload, legacyUploadError, measureLegacyTexture } from ${helper};\n` + source;
      replace('    gl.texSubImage3D(...args);\n    const code = error();',
        "    measureLegacyTexture('upload', () => gl.texSubImage3D(...args));\n    checkLegacyUpload(() => {\n    if (failed || retryQueued) return;\n    const code = legacyUploadError(gl);");
      // Close the deferred check inside upload, before its existing closing brace.
      replace('      getRenderingEngines().forEach(engine => engine.render());\n    });\n  };',
        '      getRenderingEngines().forEach(engine => engine.render());\n    });\n    });\n  };');
      replace('try { value.apply(target, actual); }', "try { measureLegacyTexture('allocation', () => value.apply(target, actual)); }");
    }
  }
  if (this.resourcePath.endsWith('orbitalGpuProfile.ts')) {
    if (this.getOptions?.().hardwareFirst) {
      const from = "['previous-graphics-error', 'limited-memory'].includes(automatic.reason)";
      if (!source.includes(from)) throw new Error('Legacy hardware profile patch no longer matches');
      return source.replace(from, "['previous-graphics-error', 'limited-memory', 'legacy-intel'].includes(automatic.reason)");
    }
    const from = "return { budgetBytes: MINIMUM_TEXTURE_BUDGET, reason: 'software-webgl' };";
    if (!source.includes(from)) throw new Error('Legacy software profile patch no longer matches');
    // SwiftShader stores resources in host RAM. Use the existing desktop texture
    // ceiling and retain the existing maximum 2x Z sampling guard.
    return source.replace(from, "return { budgetBytes: 768 * MiB, reason: 'software-webgl' };");
  }
  return source;
};
