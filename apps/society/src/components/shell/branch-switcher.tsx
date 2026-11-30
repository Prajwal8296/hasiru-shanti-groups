import { Select } from '../ui/select';

/**
 * Branch scope display for the signed-in user. Admin sessions see
 * "All branches"; the selection is a placeholder until branch-aware
 * screens consume it in later tasks.
 */
export function BranchSwitcher({ branches }: { branches: string[] }) {
  const options = branches.length > 0 ? branches : ['*'];

  return (
    <div className="flex items-center gap-2">
      <label htmlFor="branch-switcher" className="text-xs font-medium text-slate-600">
        Branch
      </label>
      <Select
        id="branch-switcher"
        name="branch"
        defaultValue={options[0]}
        className="w-auto min-w-32 px-2 py-1.5 text-xs"
      >
        {options.map((branch) => (
          <option key={branch} value={branch}>
            {branch === '*' ? 'All branches' : branch}
          </option>
        ))}
      </Select>
    </div>
  );
}
