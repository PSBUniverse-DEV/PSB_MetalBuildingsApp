import { connection } from "next/server";
import DesignsDashboardView from "./DesignsDashboardView";

export default async function DesignsDashboardPage() {
  await connection();
  return <DesignsDashboardView />;
}