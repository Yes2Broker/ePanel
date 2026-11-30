/** Amber tag on a value that is old text, not (yet) in Lists. Admin adds or merges it on the Lists page. */
export function NotInLists({ what }: { what?: string }) {
  return (
    <span title={`${what ? `${what} ` : ""}not in Lists. Admin can add it on the Lists page.`}
      className="ml-1.5 inline-flex whitespace-nowrap rounded-full bg-status-warningBg px-1.5 py-px align-middle text-[0.6875rem] font-medium text-status-warning">
      not in Lists
    </span>
  );
}
