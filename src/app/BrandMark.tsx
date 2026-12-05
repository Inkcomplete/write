/** The app's logo (public/icon.svg), shown beside a visible name, so it is decorative. */
export default function BrandMark() {
  return <img className="brand-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={28} height={28} />;
}
