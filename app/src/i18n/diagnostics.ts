import { translateText } from './runtime';
import type { Locale } from './registry';
// Compatibility adapter for existing worker diagnostics. Capture parameters only
// from known complete messages; render the resulting translation as React text.
const patterns: [RegExp, string, string[]][] = [
  [/^Malformed quotes at row (\d+), column (\d+)\.$/, 'Malformed quotes at row {{row}}, column {{column}}.', ['row','column']],
  [/^Unclosed quoted field at row (\d+), column (\d+)\.$/, 'Unclosed quoted field at row {{row}}, column {{column}}.', ['row','column']],
  [/^Header renamed to (.+)\.$/, 'Header renamed to {{name}}.', ['name']],
  [/^(\d+) of (\d+) cells in (.+) are not numbers\.$/, '{{count}} of {{total}} cells in {{name}} are not numbers.', ['count','total','name']],
  [/^Integer precision would be lost in (.+); suggested as category\.$/, 'Integer precision would be lost in {{name}}; suggested as category.', ['name']],
  [/^Leading-zero identifiers in (.+); suggested as category\.$/, 'Leading-zero identifiers in {{name}}; suggested as category.', ['name']],
  [/^(.+): n < 5; observations are overlaid\.$/, '{{name}}: n < 5; observations are overlaid.', ['name']],
  [/^(.+): singleton or zero variance; no density is drawn\.$/, '{{name}}: singleton or zero variance; no density is drawn.', ['name']],
  [/^(\d+) duplicate observations combined using (.+)\.$/, '{{count}} duplicate observations combined using {{method}}.', ['count','method']],
  [/^Statistics recomputed from (.+) to (.+)\.$/, 'Statistics recomputed from {{before}} to {{after}}.', ['before','after']],
];
export function translateDiagnostic(text: string, locale: Locale) {
  if(text.length > 4096) return null;
  for(const [pattern,key,names] of patterns) {
    const match=pattern.exec(text);
    if(match) return translateText(key,locale,Object.fromEntries(names.map((name,index)=>[name,match[index+1]!])),'data');
  }
  return null;
}
