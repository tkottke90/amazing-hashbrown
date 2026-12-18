import { downloadYaml } from '@/lib/download-file';

describe('downloadYaml', () => {
  it('clicks an anchor carrying the file name and frees the object URL', () => {
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    let name = '';
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      name = this.download;
    });
    downloadYaml('out.yaml', 'a: 1');
    expect(name).toBe('out.yaml');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
    click.mockRestore();
  });
});
