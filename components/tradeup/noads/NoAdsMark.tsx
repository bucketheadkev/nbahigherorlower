/** The same No Ads symbol as the Starter Bundle: ADS, crossed out. Used on Home and the purchase screen. */
export function NoAdsMark() {
  return (
    <span className="noads-mark">
      <span className="noads-mark__ads">ADS</span>
      <span className="noads-mark__ban" />
    </span>
  );
}
