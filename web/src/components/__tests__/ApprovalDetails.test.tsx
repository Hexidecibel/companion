import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApprovalDetails } from '../ApprovalDetails';

describe('ApprovalDetails', () => {
  const box = { title: 'Bash command', command: 'row 40\nEOF' };

  it('says that the top is hidden', () => {
    render(<ApprovalDetails approval={{ ...box, hiddenLines: 32 }} />);
    expect(screen.getByText(/top of this prompt is hidden: 32 lines/)).toBeInTheDocument();
  });

  it('says that the whole request is shown when it is', () => {
    render(<ApprovalDetails approval={{ ...box, hiddenLines: 32, fromCall: true }} />);
    expect(screen.getByText(/32 lines above it are hidden.*whole request/)).toBeInTheDocument();
  });

  it('shows the remark and the answers left to the terminal', () => {
    render(<ApprovalDetails approval={{ ...box, note: 'Cannot be checked', terminalOnly: ['Tell Claude what to change'] }} />);
    expect(screen.getByText('Cannot be checked')).toBeInTheDocument();
    expect(screen.getByText('Only in the terminal: Tell Claude what to change')).toBeInTheDocument();
    expect(screen.queryByText(/hidden/)).toBeNull();
  });
});
