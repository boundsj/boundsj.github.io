// What must never be in this public repository. leaksIn() says what it found, never the thing itself.
import os from 'node:os';

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LEAKS = [
  ['a private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['a key of Amazon', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['a token of GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50})/],
  ['a key of an AI service', /\bsk[-_](?:[a-z]+-)*[A-Za-z0-9_]{32}/],
  ['a token of Slack', /\bxox[abeoprs]-[A-Za-z0-9-]{10}/],
  ['a key of Google', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['a secret token of Mapbox', /\bsk\.eyJ[A-Za-z0-9_-]{20}/],
  ['the address of a secret in 1Password', /\bop:\/\/[\w .-]+\/[\w .-]+/],
  ['a path of somebody\'s computer', new RegExp(`/Users/[A-Za-z][\\w.-]*/|${escaped(os.homedir())}`)],
  ['the name of a computer in a private network', /\b[\w-]+\.ts\.net\b/],
  ['the address of a computer in a private network', /(?<![\d.])100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}(?![\d.])/],
];

export const leaksIn = (text) => LEAKS.filter(([, pattern]) => pattern.test(text)).map(([what]) => what);
