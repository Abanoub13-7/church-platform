import logo from '../../assets/deacons-logo.jpg';

export const DEACONS_SCHOOL_NAME = 'مدرسة الملكة والأنبا ابرآم للشمامسة';

/** Identity strip for the deacons school pages (logo + school name). */
export function DeaconsBrand({ size = 56, className = '' }: { size?: number; className?: string }) {
  return (
    <div className={`deacons-brand flex items-center gap-3 ${className}`}>
      <img src={logo} alt="" width={size} height={size} className="rounded-full" style={{ width: size, height: size, background: '#000' }} />
      <p className="font-bold" style={{ color: '#1c2b5a' }}>{DEACONS_SCHOOL_NAME}</p>
    </div>
  );
}
