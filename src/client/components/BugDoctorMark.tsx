import bugDoctorIconUrl from '../../../icon.svg';

/** Brand mark shared by the homepage masthead and the breadcrumb's home link. Decorative by default. */
export function BugDoctorMark({ size = 64, className }: { size?: number; className?: string }) {
  return (
    <img
      src={bugDoctorIconUrl}
      width={size}
      height={size}
      className={className}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
