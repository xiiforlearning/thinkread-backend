import { CEFR_WORDS } from './cefr-list';
import { CefrLevel } from './word.enums';

const ORDER: readonly CefrLevel[] = [
  CefrLevel.A1,
  CefrLevel.A2,
  CefrLevel.B1,
  CefrLevel.B2,
  CefrLevel.C1,
  CefrLevel.C2,
];

/** 1 (A1) … 6 (C2). */
export function cefrRank(level: CefrLevel): number {
  return ORDER.indexOf(level) + 1;
}

let index: Map<string, CefrLevel> | null = null;

function list(): Map<string, CefrLevel> {
  if (index) return index;
  index = new Map();
  for (const level of ORDER) {
    for (const word of CEFR_WORDS[level].split(' ')) if (word) index.set(word, level);
  }
  return index;
}

/** Irregular forms whose dictionary form the endings cannot reach (and that the list reads otherwise). */
const IRREGULAR: Record<string, string> = {
  found: 'find',
  felt: 'feel',
  left: 'leave',
  lay: 'lie',
  saw: 'see',
  rose: 'rise',
  wound: 'wind',
  bore: 'bear',
  fell: 'fall',
  ground: 'grind',
  shot: 'shoot',
  lit: 'light',
  bound: 'bind',
  led: 'lead',
  spoke: 'speak',
  stole: 'steal',
  struck: 'strike',
  swore: 'swear',
  tore: 'tear',
  wore: 'wear',
  woke: 'wake',
  wove: 'weave',
  drove: 'drive',
  froze: 'freeze',
  hid: 'hide',
  hung: 'hang',
  fled: 'flee',
  dug: 'dig',
  sought: 'seek',
  taught: 'teach',
  caught: 'catch',
  bought: 'buy',
  brought: 'bring',
  thought: 'think',
  fought: 'fight',
  held: 'hold',
  kept: 'keep',
  slept: 'sleep',
  meant: 'mean',
  spent: 'spend',
  sent: 'send',
  built: 'build',
  lost: 'lose',
  told: 'tell',
  sold: 'sell',
  heard: 'hear',
  knew: 'know',
  grew: 'grow',
  threw: 'throw',
  flew: 'fly',
  drew: 'draw',
  began: 'begin',
  became: 'become',
  came: 'come',
  gave: 'give',
  took: 'take',
  stood: 'stand',
  understood: 'understand',
  children: 'child',
  men: 'man',
  women: 'woman',
  feet: 'foot',
  teeth: 'tooth',
  mice: 'mouse',
  people: 'person',
};

/**
 * Dictionary forms a text token may come from: "underscores" → underscore, "striking" →
 * strike, "tried" → try, "bigger" → big. Guesses, checked against a word list by the caller —
 * a form that is not a word simply is not found.
 */
export function baseForms(token: string): string[] {
  const w = token.toLowerCase().replace(/[’`]/g, "'").replace(/'s$/, '');
  const out = new Set<string>([w]);
  const irregular = IRREGULAR[w];
  if (irregular) out.add(irregular);
  const add = (s: string): void => {
    if (s.length >= 2) out.add(s);
  };
  if (w.endsWith('ies')) add(`${w.slice(0, -3)}y`);
  if (w.endsWith('es')) add(w.slice(0, -2));
  if (w.endsWith('s')) add(w.slice(0, -1));
  if (w.endsWith('ied')) add(`${w.slice(0, -3)}y`);
  if (w.endsWith('ed')) {
    add(w.slice(0, -2));
    add(w.slice(0, -1));
    if (/(.)\1ed$/.test(w)) add(w.slice(0, -3));
  }
  if (w.endsWith('ing')) {
    add(w.slice(0, -3));
    add(`${w.slice(0, -3)}e`);
    if (/(.)\1ing$/.test(w)) add(w.slice(0, -4));
  }
  if (w.endsWith('ly')) {
    add(w.slice(0, -2));
    if (w.endsWith('ily')) add(`${w.slice(0, -3)}y`);
    if (w.endsWith('ally')) add(w.slice(0, -4));
  }
  if (w.endsWith('er')) {
    add(w.slice(0, -2));
    add(w.slice(0, -1));
    if (/(.)\1er$/.test(w)) add(w.slice(0, -3));
  }
  if (w.endsWith('est')) {
    add(w.slice(0, -3));
    add(w.slice(0, -2));
  }
  return [...out];
}

/**
 * CEFR level of a word as it stands in a text, by the open word list: the lowest level among
 * the word itself and the dictionary forms it may come from. A simple word must not look
 * advanced because of an ending or a rare homonym — "found" is the past of "find" (A1) long
 * before it is "to found" (B2). Null = the list does not know it — a name, a typo, or a rare
 * word ("pivotal", "delve"): the caller asks the lexicon and then the model about those.
 */
export function cefrOf(token: string): { level: CefrLevel; lemma: string } | null {
  const known = list();
  let best: { level: CefrLevel; lemma: string } | null = null;
  for (const form of baseForms(token)) {
    const level = known.get(form);
    if (level && (!best || cefrRank(level) < cefrRank(best.level))) best = { level, lemma: form };
  }
  return best;
}
