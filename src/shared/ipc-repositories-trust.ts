// Consent before a Project's own agent configuration loads (FR-604..FR-607). Split out of `ipc.ts`
// (over its line cap): `RefractApi`'s `repositories` member intersects this.
import type { Result } from './ipc';
import type { Repository } from './model';

export interface RepositoriesTrustApi {
  /** Records the developer's decision for one Project; applies to Sessions launched afterwards. The result has no `remote`. */
  setTrusted(id: string, trusted: boolean): Promise<Result<Repository>>;
}
