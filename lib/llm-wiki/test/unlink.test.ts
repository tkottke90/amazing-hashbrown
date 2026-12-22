import { expect } from 'chai';
import { unlink } from '../src/internal/unlink.js';

const isFoo = (link: string) => link === 'entities/foo';

describe('unlink', () => {
  it('keeps the alias as plain text [unit]', () => {
    expect(unlink('See [[entities/foo|the NAS]].', isFoo, 'Foo')).to.equal('See the NAS.');
  });

  it('falls back to the deleted title for a bare link [unit]', () => {
    expect(unlink('See [[entities/foo]].', isFoo, 'Foo')).to.equal('See Foo.');
  });

  it('leaves links to other pages alone [unit]', () => {
    const body = 'See [[entities/bar]].\n';
    expect(unlink(body, isFoo, 'Foo')).to.equal(body);
  });

  it('removes a link-only list item and the heading it leaves empty [unit]', () => {
    const out = unlink('Text.\n\n## Related Pages\n- [[entities/foo]]\n', isFoo, 'Foo');
    expect(out).to.not.include('Related Pages');
    expect(out).to.not.include('Foo');
  });

  it('keeps a Related Pages heading that still has another item [unit]', () => {
    const out = unlink('## Related Pages\n- [[entities/foo]]\n- [[entities/bar]]', isFoo, 'Foo');
    expect(out).to.equal('## Related Pages\n- [[entities/bar]]');
  });

  it('keeps a list item that has other text [unit]', () => {
    expect(unlink('- runs on [[entities/foo]]', isFoo, 'Foo')).to.equal('- runs on Foo');
  });
});
