/** «Κεφαλίδα» της προβολής PDF: το κείμενο πάνω από μια παρτίδα του βιβλίου γίνεται επικεφαλίδες PGN. */
import { describe, expect, it } from 'vitest';
import { mergeHeaders, playerName, readDate, readHeaderText, readPlace, textLines } from '../src/core/headerSnip.ts';

describe('Κεφαλίδα από απόκομμα', () => {
  it('παίκτες με παύλα και τόπος με γύρο και χρονιά σε δύο γραμμές', () => {
    expect(readHeaderText(['Max Euwe - Paul Keres', 'Netherlands (9) 1940'])).toEqual({
      headers: { White: 'Euwe, Max', Black: 'Keres, Paul', Site: 'Netherlands', Round: '9', Date: '1940.??.??' },
      unused: [],
    });
  });

  it('ζευγάρι με τόπο και χρονιά στην ίδια γραμμή, και με αρχικά', () => {
    expect(readHeaderText(['Jose Raul Capablanca – T.A. Carter, Saint Louis (simul) 1909']).headers).toEqual({
      White: 'Capablanca, Jose Raul',
      Black: 'Carter, T.A.',
      Site: 'Saint Louis',
      Event: 'simul',
      Date: '1909.??.??',
    });
    expect(readHeaderText(['M.Euwe – P.Keres']).headers).toEqual({ White: 'Euwe, M.', Black: 'Keres, P.' });
  });

  it('ονόματα σε μορφή βάσης με Elo και αποτέλεσμα', () => {
    expect(readHeaderText(['Kasparov,G (2812) - Topalov,V (2700) Wijk aan Zee 1999 1-0']).headers).toEqual({
      White: 'Kasparov, G',
      WhiteElo: '2812',
      Black: 'Topalov, V',
      BlackElo: '2700',
      Site: 'Wijk aan Zee',
      Date: '1999.??.??',
      Result: '1-0',
    });
    expect(readHeaderText(['Euwe, Max - Keres, Paul']).headers).toEqual({ White: 'Euwe, Max', Black: 'Keres, Paul' });
  });

  it('τουρνουά και τόπος, ολόκληρη ημερομηνία', () => {
    expect(readHeaderText(['Botvinnik - Tal', 'World Championship, Moscow 1960', '15.03.1960']).headers).toEqual({
      White: 'Botvinnik',
      Black: 'Tal',
      Event: 'World Championship',
      Site: 'Moscow',
      Date: '1960.??.??',
    });
    expect(readPlace('Linares, 23 February 1994')).toEqual({ Site: 'Linares', Date: '1994.02.23' });
  });

  it('δύο ονόματα σε δύο γραμμές, «vs», κεφαλαία', () => {
    expect(readHeaderText(['Game 12', 'Anatoly Karpov', 'Garry Kasparov', 'Moscow 1985']).headers).toEqual({
      White: 'Karpov, Anatoly',
      Black: 'Kasparov, Garry',
      Site: 'Moscow',
      Date: '1985.??.??',
    });
    expect(readHeaderText(['FISCHER vs SPASSKY']).headers).toEqual({ White: 'Fischer', Black: 'Spassky' });
    expect(readHeaderText(['1. Enklaar - Andersson', 'Amsterdam 1973']).headers.Site).toBe('Amsterdam');
  });

  it('πεδία με όνομα, σε πολλές γλώσσες, και ετικέτες PGN', () => {
    expect(readHeaderText(['Brancas: Mequinho', 'Pretas: Petrosian', 'Torneio: Interzonal', 'Data: 12 de maio de 1973', 'Rodada: 5']).headers).toEqual({
      White: 'Mequinho',
      Black: 'Petrosian',
      Event: 'Interzonal',
      Date: '1973.05.12',
      Round: '5',
    });
    expect(readHeaderText(['[White "Short, Nigel"]', '[ECO "B90"]', 'Annotated by John Nunn']).headers).toEqual({
      White: 'Short, Nigel',
      ECO: 'B90',
      Annotator: 'Nunn, John',
    });
  });

  it('ό,τι δεν διαβάζεται μένει στο unused', () => {
    const r = readHeaderText(['Sicilian Defence [B90]', 'A Remarkable sacrifice.']);
    expect(r.headers).toEqual({ ECO: 'B90' });
    expect(r.unused.sort()).toEqual(['A Remarkable sacrifice.', 'Sicilian Defence [B90]']);
  });

  it('ημερομηνίες', () => {
    expect(readDate('May 1940')?.date).toBe('1940.05.??');
    expect(readDate('Oct. 4, 2004')?.date).toBe('2004.10.04');
    expect(readDate('1999.01.23')?.date).toBe('1999.01.23');
    expect(readDate('12/31/1999')?.date).toBe('1999.12.31');
    expect(readDate('1993/94')?.date).toBe('1993.??.??');
    expect(readDate('move 23')).toBeNull();
  });

  it('ονόματα PGN', () => {
    expect(playerName('J.van der Wiel')).toBe('van der Wiel, J.');
    expect(playerName('Vallejo Pons')).toBe('Pons, Vallejo');
    expect(playerName('N.N.')).toBe('NN');
    expect(playerName('Kasparov,G')).toBe('Kasparov, G');
  });

  it('τα κομμάτια κειμένου του PDF σε γραμμές, με κενά ανάμεσα στις λέξεις', () => {
    const piece = (str: string, x: number, y: number, w: number) => ({ str, x, y, w, h: 10 });
    expect(
      textLines([
        piece('Netherlands', 0, 31, 55),
        piece('(9)', 58, 31, 12),
        piece('1940', 73, 30.5, 20),
        piece('Max', 0, 15, 18),
        piece('Euwe', 20, 15, 24),
        piece('-', 46, 15, 4),
        piece('Paul', 52, 15.4, 20),
        piece('Keres', 72, 15, 26),
      ]),
    ).toEqual(['Max Euwe - PaulKeres', 'Netherlands (9) 1940']);
  });

  it('μόνο τα κενά πεδία, εκτός αν ζητηθεί αντικατάσταση', () => {
    const cur = { White: '?', Black: 'Keres', Date: '????.??.??', Result: '*' };
    expect(mergeHeaders(cur, { White: 'Euwe, Max', Black: 'Keres, Paul', Date: '1940.??.??' }, false)).toEqual({
      White: 'Euwe, Max',
      Black: 'Keres',
      Date: '1940.??.??',
      Result: '*',
    });
    expect(mergeHeaders(cur, { Black: 'Keres, Paul' }, true).Black).toBe('Keres, Paul');
  });
});
