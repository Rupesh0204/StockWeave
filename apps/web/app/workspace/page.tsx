import Workspace from "./workspace";
export default function Page() {
  return <Workspace api={process.env.API_URL || "http://127.0.0.1:4000"} />;
}
