import { beforeEach, describe, expect, it } from 'vitest';
import { readStoredLaunchModel, sanitizeLaunchChoice, writeStoredLaunchModel } from '../LaunchModelPicker';
import type { ModelOptionsResponse } from '../../types/model';

const options: ModelOptionsResponse = {
  agent: 'claude',
  models: [
    { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['low', 'medium', 'high', 'max'] },
    { id: 'claude-haiku-5-5', label: 'Haiku 5.5', efforts: [] },
  ],
  extraEfforts: ['auto'],
  current: null,
  canSwitch: false,
};

describe('launch model choice', () => {
  beforeEach(() => localStorage.clear());

  it('is stored per server and agent', () => {
    writeStoredLaunchModel('s1', 'claude', { model: 'claude-opus-5-5', effort: 'high' });
    expect(readStoredLaunchModel('s1', 'claude')).toEqual({ model: 'claude-opus-5-5', effort: 'high' });
    expect(readStoredLaunchModel('s1', 'codex')).toEqual({});
    expect(readStoredLaunchModel('s2', 'claude')).toEqual({});
    writeStoredLaunchModel('s1', 'claude', {});
    expect(readStoredLaunchModel('s1', 'claude')).toEqual({});
  });

  it('survives junk in storage', () => {
    localStorage.setItem('new-session-model:s1:claude', '{bad');
    expect(readStoredLaunchModel('s1', 'claude')).toEqual({});
  });

  it('drops models / efforts the daemon does not offer', () => {
    expect(sanitizeLaunchChoice({ model: 'gone', effort: 'high' }, options)).toEqual({ effort: 'high' });
    expect(sanitizeLaunchChoice({ model: 'claude-haiku-5-5', effort: 'high' }, options)).toEqual({ model: 'claude-haiku-5-5' });
    expect(sanitizeLaunchChoice({ model: 'claude-haiku-5-5', effort: 'auto' }, options)).toEqual({
      model: 'claude-haiku-5-5',
      effort: 'auto',
    });
  });
});
