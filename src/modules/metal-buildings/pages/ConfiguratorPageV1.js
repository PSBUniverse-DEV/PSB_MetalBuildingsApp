import { connection } from "next/server";
import { loadConfiguratorData } from "../data/metalBuildings.actions";
import ConfiguratorViewV1 from "./ConfiguratorViewV1";

export default async function ConfiguratorPageV1({ searchParams }) {
  await connection();
  // ?design=<id> opens a saved design (link from the Saved Designs dashboard).
  const { design } = (await searchParams) ?? {};
  const data = await loadConfiguratorData();
  return <ConfiguratorViewV1 data={data} openDesignId={Number(design) || null} />;
}