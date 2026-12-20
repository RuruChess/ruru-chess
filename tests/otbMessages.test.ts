import { afterEach, describe, expect, it } from 'vitest';
import { loadLanguage, setLanguage } from '../src/web/i18n.ts';
import { otbError, otbMessage } from '../src/web/otb/messages.ts';
import { parseChessResultsXlsx } from '../src/server/otbXlsx.ts';

afterEach(() => setLanguage('en'));
describe('OTB import messages', () => {
  it('translates a real local XLSX parser error without altering the server error', async () => {
    let original = '';
    try { parseChessResultsXlsx(Buffer.from('not a zip')); } catch (e) { original = (e as Error).message; }
    expect(original).toBe('Μη έγκυρο αρχείο .xlsx (δεν βρέθηκε έγκυρη δομή ZIP).');
    const error = new Error(original);
    await loadLanguage('de');
    expect(otbError(error).message).toBe('Ungültige .xlsx-Datei: Es wurde keine gültige ZIP-Struktur gefunden.');
    expect(error.message).toBe(original);
    await loadLanguage('el'); expect(otbMessage(original)).toBe(original);
    await loadLanguage('en'); expect(otbMessage(original)).toBe('Invalid .xlsx file (no valid ZIP structure found).');
  });
  it('shows common import errors and numeric limits in the seven additional languages', async () => {
    const invalid = 'Μη έγκυρο αρχείο .xlsx (δεν βρέθηκε έγκυρη δομή ZIP).';
    const expected = {
      fr: 'Fichier .xlsx invalide : aucune structure ZIP valide n’a été trouvée.',
      es: 'Archivo .xlsx no válido: no se encontró una estructura ZIP válida.',
      ru: 'Некорректный файл .xlsx: действительная структура ZIP не найдена.',
      uk: 'Некоректний файл .xlsx: дійсну структуру ZIP не знайдено.',
      tr: 'Geçersiz .xlsx dosyası: geçerli bir ZIP yapısı bulunamadı.',
      uz: '.xlsx fayli yaroqsiz: yaroqli ZIP tuzilmasi topilmadi.',
      zh: '.xlsx 文件无效：未找到有效的 ZIP 结构。',
    } as const;
    const allMessages = [
      ['Κενό αρχείο.', 'The file is empty.'],
      ['Το αρχείο υπερβαίνει το όριο των 16 MB.', 'The file exceeds the 16 MB limit.'],
      ['Το αρχείο δεν είναι έγκυρο JSON ή .json.gz.', 'The file is not valid JSON or .json.gz.'],
      ['Το αρχείο δεν βρέθηκε.', 'The file was not found.'],
      ['Δεν δόθηκε αρχείο .xlsx.', 'No .xlsx file was provided.'],
      ['Κενό αρχείο .xlsx.', 'The .xlsx file is empty.'],
      ['Το αρχείο .xlsx υπερβαίνει το όριο των 15 MB.', 'The .xlsx file exceeds the 15 MB limit.'],
      [invalid, 'Invalid .xlsx file (no valid ZIP structure found).'],
      ['Η μορφή ZIP64 δεν υποστηρίζεται.', 'ZIP64 is not supported.'],
      ['Κομμένο αρχείο .xlsx.', 'The .xlsx file is truncated.'],
      ['Δεν βρέθηκαν γραμμές παικτών κάτω από την επικεφαλίδα.', 'No player rows were found below the header.'],
      ['Μη υποστηριζόμενη μέθοδος συμπίεσης ZIP (8).', 'Unsupported ZIP compression method (8).'],
    ];
    for (const [lang, text] of Object.entries(expected)) {
      await loadLanguage(lang as keyof typeof expected);
      for (const [original, english] of allMessages) expect(otbMessage(original)).not.toBe(english);
      expect(otbMessage(invalid)).toBe(text);
      expect(otbMessage('Το αρχείο υπερβαίνει το όριο των 16 MB.')).toContain('16');
      expect(otbMessage('Το αρχείο .xlsx υπερβαίνει το όριο των 15 MB.')).toContain('15');
      expect(otbMessage('Μη υποστηριζόμενη μέθοδος συμπίεσης ZIP (8).')).toContain('8');
      expect(otbMessage('Δεν βρέθηκαν γραμμές παικτών κάτω από την επικεφαλίδα.')).not.toBe('No player rows were found below the header.');
      expect(otbMessage('Unknown {literal}')).toBe('Unknown {literal}');
    }
  });
  it('preserves unknown messages and localizes only complete, known warnings', async () => {
    const warning = 'Δεν βρέθηκαν γραμμές παικτών κάτω από την επικεφαλίδα.';
    const unknown = 'Original {count}: GM – 20 places';
    await loadLanguage('de');
    expect(otbMessage(warning)).toBe('Unter der Kopfzeile wurden keine Spielerzeilen gefunden.');
    expect(otbMessage(unknown)).toBe(unknown);
    expect(otbMessage('toString')).toBe('toString');
    expect(otbMessage('__proto__')).toBe('__proto__');
    expect(otbMessage('Μη υποστηριζόμενη μέθοδος συμπίεσης ZIP (8).')).toBe('Nicht unterstützte ZIP-Kompressionsmethode (8).');
    expect(otbMessage('Μη υποστηριζόμενη μέθοδος συμπίεσης ZIP (8). Extra')).toBe('Μη υποστηριζόμενη μέθοδος συμπίεσης ZIP (8). Extra');
    await loadLanguage('el'); expect(otbMessage(warning)).toBe(warning);
  });
});
