import { describe, it } from 'mocha';
import { expect } from 'chai';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { extractConfigSnippets, validateConfigSnippet } from './docs-yaml-snippets.js';

const DOCS_DIR = path.resolve(import.meta.dirname, '../../../docs-site/content/docs');

describe('extractConfigSnippets', () => {
  const page = [
    '## Add a thing',
    '',
    '#### In the app',
    '',
    '```yaml',
    'ignored: true',
    '```',
    '',
    '#### In config.yaml',
    '',
    '```yaml',
    'defaultProvider: local',
    '```',
    '',
    '```yaml skip',
    'illustrative: true',
    '```',
    '',
    '## Next',
    '',
    '```yaml',
    'outside: true',
    '```',
  ].join('\n');

  it('takes only yaml fences under an "In config.yaml" heading [unit]', () => {
    expect(extractConfigSnippets('x.md', page).map((s) => s.text)).to.deep.equal([
      'defaultProvider: local',
    ]);
  });

  it('reports the line of the opening fence so a failure points at it [unit]', () => {
    expect(extractConfigSnippets('x.md', page)[0]!.line).to.equal(11);
  });

  it('skips a fence marked "yaml skip" [unit]', () => {
    const texts = extractConfigSnippets('x.md', page).map((s) => s.text);
    expect(texts).not.to.include('illustrative: true');
  });
});

describe('validateConfigSnippet', () => {
  it('accepts a well-formed provider [unit]', () => {
    const text =
      'providers:\n  - name: local\n    type: ollama\n    baseUrl: http://localhost:11434\n';
    expect(validateConfigSnippet(text)).to.deep.equal([]);
  });

  it('rejects an option the provider schema does not know, naming it [unit]', () => {
    const text = 'providers:\n  - name: local\n    type: ollama\n    api_key: x\n';
    expect(validateConfigSnippet(text)).to.deep.equal(['providers[0].api_key: not a known option']);
  });

  it('rejects a wrong value type with the path to it [unit]', () => {
    const text = 'embeddings:\n  enabled: "yes"\n';
    expect(validateConfigSnippet(text).join()).to.contain('embeddings.enabled');
  });

  it('rejects an unknown top-level key rather than skipping it [unit]', () => {
    expect(validateConfigSnippet('mystery: 1\n')).to.deep.equal([
      'mystery: not a known top-level config key',
    ]);
  });

  it('accepts a plain scalar key such as defaultProvider [unit]', () => {
    expect(validateConfigSnippet('defaultProvider: local\n')).to.deep.equal([]);
  });

  it('rejects text that is not a mapping, such as a bare list [unit]', () => {
    expect(validateConfigSnippet('- name: local\n')).to.deep.equal([
      'must be a mapping of top-level config keys',
    ]);
  });

  it('accepts an openai-compatible provider using OIDC auth [unit]', () => {
    const text = [
      'providers:',
      '  - name: gateway',
      '    type: openai-compatible',
      '    baseUrl: https://llm.example.internal/v1',
      '    authMode: oidc',
      '    auth:',
      '      tokenUrl: https://idp.example.internal/token',
      '      clientId: app',
      '      clientSecret: ${GATEWAY_SECRET}',
    ].join('\n');
    expect(validateConfigSnippet(text)).to.deep.equal([]);
  });
});

describe('config.yaml snippets in the Docs Pages', () => {
  const files = readdirSync(DOCS_DIR, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.md'));

  it('are all valid against the schemas the API loads config with [unit]', () => {
    const problems = files.flatMap((file) =>
      extractConfigSnippets(file, readFileSync(path.join(DOCS_DIR, file), 'utf8')).flatMap(
        (snippet) =>
          validateConfigSnippet(snippet.text).map((p) => `${snippet.file}:${snippet.line} ${p}`),
      ),
    );
    expect(problems, 'fix the snippet, or mark it ```yaml skip and say why').to.deep.equal([]);
  });
});
