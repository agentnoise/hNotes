import { beforeEach, describe, expect, it } from 'vitest';
import {
  fileExtension,
  getPluginViewer,
  getPluginViewerExtensions,
  isPluginFilePath,
  registerPluginViewers,
  resetPluginViewers,
  unregisterPluginViewers,
} from './pluginFileViewers';

describe('pluginFileViewers', () => {
  beforeEach(() => resetPluginViewers());

  it('reads extensions', () => {
    expect(fileExtension('a/b/Part.STL')).toBe('stl');
    expect(fileExtension('a/.hidden')).toBe('');
    expect(fileExtension('a/noext')).toBe('');
    expect(isPluginFilePath('x.stl')).toBe(true);
    expect(isPluginFilePath('x.md')).toBe(false);
    expect(isPluginFilePath('x.PDF')).toBe(false);
    expect(isPluginFilePath('folder')).toBe(false);
  });

  it('registers viewers by extension and drops hnotes types and bad ones', () => {
    registerPluginViewers(
      'model-viewer',
      [
        { extensions: ['STL', '.3mf', 'md', 'tar.gz'], view: 'views/model.html', label: '3D model' },
        { extensions: ['obj'], view: '' },
      ],
      ['file'],
    );
    expect(getPluginViewerExtensions()).toEqual(['3mf', 'stl']);
    expect(getPluginViewer('p/base.Stl')).toEqual({
      pluginId: 'model-viewer',
      extension: 'stl',
      view: 'views/model.html',
      label: '3D model',
      endpoints: ['file'],
    });
    expect(getPluginViewer('p/a.md')).toBeNull();
  });

  it('keeps an extension with the plugin that registered it first', () => {
    registerPluginViewers('a', [{ extensions: ['stl'], view: 'a.html' }]);
    registerPluginViewers('b', [{ extensions: ['stl', 'step'], view: 'b.html' }]);
    expect(getPluginViewer('x.stl')?.pluginId).toBe('a');
    expect(getPluginViewer('x.step')?.label).toBe('.step file');
    unregisterPluginViewers('a');
    expect(getPluginViewer('x.stl')).toBeNull();
    expect(getPluginViewer('x.step')?.pluginId).toBe('b');
  });
});
