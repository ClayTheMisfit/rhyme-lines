/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import {
  buildPronunciationDataAsset,
  exportPronunciationDataIndex,
  getPronunciationAssetEntry,
  installTransferredPronunciationData,
  installPronunciationData,
  PRONUNCIATION_DATA_FILENAME,
  serializePronunciationDataAsset,
  validatePronunciationDataAsset,
} from '@/lib/phonetics/pronunciationData'
import { parseCmuDictWithDiagnostics } from '@/lib/rhyme-db/cmuDict'

describe('generated pronunciation data', () => {
  it('validates the generated CMUdict asset and preserves all supported records', () => {
    const assetPath = path.join(process.cwd(), 'public', 'rhyme-db', PRONUNCIATION_DATA_FILENAME)
    const bytes = fs.readFileSync(assetPath)
    const asset = validatePronunciationDataAsset(bytes)

    expect(asset.version).toBe(2)
    expect(asset.lexemeCount).toBeGreaterThan(120_000)
    expect(asset.variantCount).toBeGreaterThan(130_000)
    installPronunciationData(bytes)
    expect(getPronunciationAssetEntry('read')).toHaveLength(2)
    expect(getPronunciationAssetEntry('through')).toEqual([[1, 'TH R UW1']])
    expect(getPronunciationAssetEntry('blorple')).toBeUndefined()
    expect(getPronunciationAssetEntry('zintavex')).toBeUndefined()
  })

  it('builds byte-stable sorted records from the shared parser output', () => {
    const sourcePath = path.join(process.cwd(), 'data', 'cmudict', 'cmudict.dict')
    const { entries } = parseCmuDictWithDiagnostics(fs.readFileSync(sourcePath, 'utf8'))
    const first = buildPronunciationDataAsset(entries)
    const second = buildPronunciationDataAsset(entries)

    expect(JSON.stringify(first)).toBe(JSON.stringify(second))
    expect(serializePronunciationDataAsset(first)).toBe(serializePronunciationDataAsset(second))
    expect(serializePronunciationDataAsset(first)).toBe(
      fs.readFileSync(
        path.join(process.cwd(), 'public', 'rhyme-db', PRONUNCIATION_DATA_FILENAME),
        'utf8',
      ),
    )
    expect(first.entries.map(([word]) => word)).toEqual([...first.entries.map(([word]) => word)].sort())
  })

  it('preserves the vendored heteronym variants in stable dictionary order', () => {
    const assetPath = path.join(process.cwd(), 'public', 'rhyme-db', PRONUNCIATION_DATA_FILENAME)
    installPronunciationData(fs.readFileSync(assetPath))

    const expectedVariants: Record<string, string[]> = {
      read: ['R EH1 D', 'R IY1 D'],
      lead: ['L EH1 D', 'L IY1 D'],
      wind: ['W AY1 N D', 'W IH1 N D'],
      bow: ['B AW1', 'B OW1'],
      tear: ['T EH1 R', 'T IH1 R'],
      live: ['L AY1 V', 'L IH1 V'],
      close: ['K L OW1 S', 'K L OW1 Z'],
      present: ['P R EH1 Z AH0 N T', 'P R IY0 Z EH1 N T', 'P ER0 Z EH1 N T'],
      record: ['R AH0 K AO1 R D', 'R EH1 K ER0 D', 'R IH0 K AO1 R D'],
      bass: ['B AE1 S', 'B EY1 S'],
    }

    for (const [lexeme, expected] of Object.entries(expectedVariants)) {
      expect(getPronunciationAssetEntry(lexeme)?.map(([, phones]) => phones)).toEqual(expected)
    }
  })

  it('installs transferred indexes safely without exposing mutable cached buffers', () => {
    const assetPath = path.join(process.cwd(), 'public', 'rhyme-db', PRONUNCIATION_DATA_FILENAME)
    installPronunciationData(fs.readFileSync(assetPath))
    const transfer = exportPronunciationDataIndex()

    installTransferredPronunciationData(transfer)
    new Uint8Array(transfer.bytes)[0] = 0
    new Uint32Array(transfer.entryOffsets)[0] = 0

    expect(getPronunciationAssetEntry('read')).toHaveLength(2)
    expect(getPronunciationAssetEntry('through')).toEqual([[1, 'TH R UW1']])
    expect(() => installTransferredPronunciationData({
      ...transfer,
      entryOffsets: new ArrayBuffer(4),
    })).toThrow(/invalid bounds/)
  })

  it('rejects malformed, unordered, and version-mismatched assets', () => {
    const header = 'RHYME-LINES-PRONUNCIATIONS\t2\tcmudict\tdata/cmudict/cmudict.dict'
    expect(() =>
      validatePronunciationDataAsset('RHYME-LINES-PRONUNCIATIONS\t999\tcmudict\tdata/cmudict/cmudict.dict\n'),
    ).toThrow(/header/)
    expect(() =>
      validatePronunciationDataAsset(`${header}\nzoo\t1\tZ UW1\napple\t2\tAE1 P AH0 L\n`),
    ).toThrow(/unordered/)
    expect(() =>
      validatePronunciationDataAsset(`${header}\nbad\t1\tB AE3 D\n`),
    ).toThrow(/ARPAbet/)
    expect(() =>
      validatePronunciationDataAsset(`${header}\nread\t1\tR EH1 D\t1\tR EH1 D\n`),
    ).toThrow(/Duplicate pronunciation variant/)
    expect(() => validatePronunciationDataAsset(`${header}\n`)).toThrow(/final record/)
  })
})
