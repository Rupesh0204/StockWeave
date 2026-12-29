import Access from "../access";
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ link?: string }>;
}) {
  return (
    <Access mode="login" invalid={(await searchParams).link === "invalid"} />
  );
}
