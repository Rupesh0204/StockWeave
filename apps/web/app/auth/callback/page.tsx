import { redirect } from "next/navigation";
export default function Callback() {
  redirect("/login?link=invalid");
}
