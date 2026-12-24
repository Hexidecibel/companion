import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { PermissionModeSheet } from '../PermissionModeSheet';
import * as backStack from '../../services/backStack';

afterEach(cleanup);

describe('PermissionModeSheet and Android Back', () => {
  it('Back closes the sheet', () => {
    const onClose = vi.fn();
    render(
      <PermissionModeSheet state={null} options={null} switchingTo={null} message={null} onPick={vi.fn()} onClose={onClose} />,
    );
    backStack.handleBackPress(vi.fn());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
