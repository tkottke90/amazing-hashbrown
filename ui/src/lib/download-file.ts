// Blob + anchor on purpose (no showSaveFilePicker): deterministic in tests.
export function downloadYaml(filename: string, yaml: string): void {
  const url = URL.createObjectURL(new Blob([yaml], { type: 'application/yaml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
