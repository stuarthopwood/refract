// The `itemRefs.*` IPC contract: the data behind the hover Item card for `#123` / `owner/repo#123` (#1155)
// and the rows of the composer `#` picker (#1789).

import type { Result } from './ipc';

/** Every text field comes from GitHub and is untrusted: render it as text, never as markup. */
export interface ItemCard {
  ownerRepo: string;
  number: number;
  kind: 'issue' | 'pull-request';
  title: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  url: string;
  createdAt: string;
  authorLogin: string;
  /** A `data:` URL (the CSP allows no remote images); null when the avatar could not be fetched. */
  avatarDataUrl: string | null;
  labels: string[];
  /** Pull requests only; `checks` and `reviewState` are null when GitHub reports none. */
  baseRef: string | null;
  headRef: string | null;
  checks: 'passing' | 'failing' | 'pending' | null;
  reviewState: 'approved' | 'changes-requested' | 'review-required' | null;
}

/** One row of the `#` picker. The title comes from GitHub and is untrusted: render it as text. */
export interface ItemSummary {
  number: number;
  kind: 'issue' | 'pull-request';
  title: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
}

/** One reference to look up; `owner` and `repo` both null means the Project's own GitHub repository. */
export interface ItemRefQuery {
  owner: string | null;
  repo: string | null;
  number: number;
}

export interface ItemRefsApi {
  /** One item's card. `owner`/`repo` both null means the Project's own GitHub repository. Called only on hover or click. */
  lookup(repositoryId: string, owner: string | null, repo: string | null, number: number): Promise<Result<ItemCard>>;
  /** The cards of 1 to 20 references, one entry per input in the same order: null where that one could not be looked up. Called only by the idle prefetch. */
  lookupMany(repositoryId: string, refs: ItemRefQuery[]): Promise<Result<(ItemCard | null)[]>>;
  /** At most 10 issues and pull requests of the Project's own repository; a digits-only query pins that number first. */
  search(repositoryId: string, query: string): Promise<Result<ItemSummary[]>>;
}
