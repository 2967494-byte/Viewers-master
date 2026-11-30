/**
 * @jest-environment node
 */
import fs from 'fs';
import dcmjs from 'dcmjs';
import { readDicomMetadataFromFile } from '../readDicomMetadataFast';

describe('readDicomMetadataFast', () => {
  it('exports readDicomMetadataFromFile', () => {
    expect(typeof readDicomMetadataFromFile).toBe('function');
  });

  it('stops before PixelData on prefix reads and never retains PixelData in dataset', async () => {
    const { DicomMetaDictionary, DicomDict } = dcmjs.data;
    const pixels = new Int16Array(256 * 256);
    const sopUid = '1.2.826.0.1.3680043.8.498.123456';
    const meta = {
      FileMetaInformationVersion: new Uint8Array([0, 1]).buffer,
      MediaStorageSOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
      MediaStorageSOPInstanceUID: sopUid,
      TransferSyntaxUID: '1.2.840.10008.1.2.1',
    };
    const rawDataset = {
      _vrMap: { PixelData: 'OW' },
      SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
      SOPInstanceUID: sopUid,
      StudyInstanceUID: '1.2.826.0.1.3680043.8.498.1',
      SeriesInstanceUID: '1.2.826.0.1.3680043.8.498.2',
      Rows: 256,
      Columns: 256,
      BitsAllocated: 16,
      BitsStored: 16,
      HighBit: 15,
      PixelRepresentation: 1,
      PixelData: pixels.buffer,
    };
    const dict = new DicomDict(DicomMetaDictionary.denaturalizeDataset(meta));
    dict.dict = DicomMetaDictionary.denaturalizeDataset(rawDataset);
    const file = new File([dict.write()], 'large-slice.dcm', { type: 'application/dicom' });

    const { dataset, bytesRead, usedFullFile } = await readDicomMetadataFromFile(file);
    expect(dataset.StudyInstanceUID).toBe('1.2.826.0.1.3680043.8.498.1');
    expect(dataset.SeriesInstanceUID).toBe('1.2.826.0.1.3680043.8.498.2');
    expect(dataset.SOPInstanceUID).toBe(sopUid);
    expect(dataset.PixelData).toBeUndefined();
    expect(usedFullFile).toBe(false);
    expect(bytesRead).toBe(64 * 1024);
  });

  const fixturePath = process.env.DICOM_METADATA_TEST_FIXTURE;

  (fixturePath ? it : it.skip)('parses metadata reading only a prefix when possible', async () => {
    const buf = fs.readFileSync(fixturePath);
    const file = new File([buf], 'study.dcm', { type: 'application/dicom' });
    const { dataset, bytesRead, usedFullFile } = await readDicomMetadataFromFile(file);

    expect(dataset.StudyInstanceUID).toBeTruthy();
    expect(dataset.SeriesInstanceUID).toBeTruthy();
    expect(dataset.SOPInstanceUID || dataset.SopInstanceUID).toBeTruthy();
    expect(bytesRead).toBeGreaterThan(0);
    expect(bytesRead).toBeLessThanOrEqual(buf.length);
    if (buf.length > 512 * 1024) {
      expect(usedFullFile).toBe(false);
    }
  });
});
