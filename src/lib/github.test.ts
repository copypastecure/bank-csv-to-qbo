import { describe, expect, it } from 'vitest';
import { parseGitHubRepoUrl } from './github';

describe('parseGitHubRepoUrl', () => {
  it('returns null when empty or blank', () => {
    expect(parseGitHubRepoUrl(undefined)).toBeNull();
    expect(parseGitHubRepoUrl('')).toBeNull();
    expect(parseGitHubRepoUrl('   ')).toBeNull();
  });

  it('parses full HTTPS GitHub URLs and strips trailing slash or .git', () => {
    expect(parseGitHubRepoUrl('https://github.com/copypastecure/bank-csv-to-qbo')).toEqual({
      owner: 'copypastecure',
      repo: 'bank-csv-to-qbo',
      label: 'copypastecure/bank-csv-to-qbo',
      repoUrl: 'https://github.com/copypastecure/bank-csv-to-qbo',
      starUrl: 'https://github.com/copypastecure/bank-csv-to-qbo',
      forkUrl: 'https://github.com/copypastecure/bank-csv-to-qbo/fork',
    });

    expect(parseGitHubRepoUrl('https://github.com/copypastecure/bank-csv-to-qbo.git')).toEqual({
      owner: 'copypastecure',
      repo: 'bank-csv-to-qbo',
      label: 'copypastecure/bank-csv-to-qbo',
      repoUrl: 'https://github.com/copypastecure/bank-csv-to-qbo',
      starUrl: 'https://github.com/copypastecure/bank-csv-to-qbo',
      forkUrl: 'https://github.com/copypastecure/bank-csv-to-qbo/fork',
    });
  });

  it('accepts owner/repo shorthand and rejects non-GitHub hosts', () => {
    expect(parseGitHubRepoUrl('copypastecure/bank-csv-to-qbo')?.repoUrl).toBe(
      'https://github.com/copypastecure/bank-csv-to-qbo',
    );
    expect(parseGitHubRepoUrl('https://gitlab.com/foo/bar')).toBeNull();
    expect(parseGitHubRepoUrl('not-a-repo')).toBeNull();
  });
});
