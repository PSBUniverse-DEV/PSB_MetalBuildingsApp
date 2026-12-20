"use client";
// ═══════════════════════════════════════════════════════════
// RollupDoor — Procedural rollup/garage door component
// Fixed "Bright White" reference look on any wall: white slat curtain
// (fine horizontal slats via createRollupSlatTexture — ~4in pitch with
// soft shadow grooves), a light-gray 3-sided casing (header + jambs to
// the floor), slim light guide rails and a light bottom bar. The panel
// rolls up toward the top when `open` (smooth lerp) while the frame and
// guide rails stay fixed. `wallColor` is accepted for API compatibility
// (Opening3D always passes it) but intentionally unused — the roll-up
// door keeps its white look regardless of the wall color. `doorColor` (hex)
// colors the curtain only; empty = the white reference look.
// Props: width (ow), height (oh) in scene units; optional wallColor/open.
// ═══════════════════════════════════════════════════════════

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import FrameShell, { FRAME_D } from "../shared/FrameShell";
import { createRollupSlatTexture, ROLLUP_SLAT_TILE } from "../shared/wallRibTexture";

// Reference palette (attached design)
const CURTAIN_COLOR = "#F5F5F5";    // Bright White slat curtain
const FRAME_COLOR = "#9B7A52";      // brown casing trim (reference), same as the 45° corner trim
// (45° corners: the wall itself shows in the corners — BuildingPreviewV2 leaves them uncut.)
const BOTTOM_BAR_COLOR = "#CFCFCF"; // bottom seal bar
const FRAME_T_ROLLUP = 0.05;        // wider casing (~3.5in) per reference
// (45° corners use FRAME_COLOR for the diagonal casing pieces.)

export default function RollupDoor({ ow, oh, wallColor = null, doorColor = null, open = false, corners45 = false }) {
  // 45° (Garage Door) corners: the brown casing itself turns the top corners
  // on a 45° diagonal (shorter jambs and header joined by diagonal pieces of
  // the same width). The wall is left uncut in the corners outside each
  // diagonal (BuildingPreviewV2 openingHoles, same size). Fixed while the
  // curtain rolls up.
  const cornerC = corners45 ? Math.min(ow * 0.1, oh * 0.2) : 0;
  const frameT = FRAME_T_ROLLUP;
  // Curtain trimmed to the same 45° outline (UVs normalized 0..1 like the box).
  const curtainGeo = useMemo(() => {
    if (!corners45) return null;
    const x = ow / 2, y = oh / 2, c = cornerC;
    const s = new THREE.Shape();
    s.moveTo(-x, -y);
    s.lineTo(x, -y);
    s.lineTo(x, y - c);
    s.lineTo(x - c, y);
    s.lineTo(-x + c, y);
    s.lineTo(-x, y - c);
    s.closePath();
    const g = new THREE.ShapeGeometry(s);
    const pos = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i += 1) uv.setXY(i, (pos.getX(i) + x) / ow, (pos.getY(i) + y) / oh);
    uv.needsUpdate = true;
    return g;
  }, [corners45, ow, oh, cornerC]);
  useEffect(() => () => { curtainGeo?.dispose(); }, [curtainGeo]);
  // 45° casing as ONE mitered piece (jambs, diagonals and header share clean
  // joints, no overlapping box ends). Inner edge = the opening outline; outer
  // edge = that outline pushed out by the casing width. On the diagonal the
  // outer corners move in by frameT·(√2−1) so the width stays even.
  const frameGeo = useMemo(() => {
    if (!corners45) return null;
    const x = ow / 2, y = oh / 2, t = frameT, c = cornerC;
    const k = t * (Math.SQRT2 - 1);
    const s = new THREE.Shape();
    s.moveTo(-x - t, -y);              // outer edge, left floor
    s.lineTo(-x - t, y - c + k);
    s.lineTo(-x + c - k, y + t);
    s.lineTo(x - c + k, y + t);
    s.lineTo(x + t, y - c + k);
    s.lineTo(x + t, -y);               // outer edge, right floor
    s.lineTo(x, -y);                   // inner edge (the opening), back up
    s.lineTo(x, y - c);
    s.lineTo(x - c, y);
    s.lineTo(-x + c, y);
    s.lineTo(-x, y - c);
    s.lineTo(-x, -y);
    s.closePath();
    return new THREE.ExtrudeGeometry(s, { depth: FRAME_D, bevelEnabled: false });
  }, [corners45, ow, oh, cornerC, frameT]);
  useEffect(() => () => { frameGeo?.dispose(); }, [frameGeo]);

  // Slat curtain texture — fine horizontal slats at a fixed real-world pitch.
  const slatTex = useMemo(() => {
    const t = doorColor ? createRollupSlatTexture(doorColor, 0.25) : createRollupSlatTexture(CURTAIN_COLOR);
    t.repeat.set(1, oh / ROLLUP_SLAT_TILE);
    return t;
  }, [oh, doorColor]);
  useEffect(() => () => { slatTex.dispose(); }, [slatTex]);

  // Rolling leaf — the panel shrinks toward its top edge as it opens, reading
  // like a roll-up curtain coiling above the opening.
  const leafRef = useRef();
  useFrame(() => {
    const g = leafRef.current;
    if (!g) return;
    const target = open ? 0.03 : 1;
    const nextS = g.scale.y + (target - g.scale.y) * 0.10;
    g.scale.y = nextS;
    g.position.y += ((oh / 2) * (1 - nextS) - g.position.y) * 0.15;
  });

  return (
    <group>
      {/* Door frame — brown casing (header + jambs, open at the floor) */}
      {!corners45 && <FrameShell ow={ow} oh={oh} color={FRAME_COLOR} thickness={FRAME_T_ROLLUP} openBottom />}
      {/* 45° corners — mitered casing follows the diagonal; the wall shows
          in the corners outside it. */}
      {corners45 && (
        <mesh geometry={frameGeo}>
          <meshStandardMaterial color={FRAME_COLOR} roughness={0.3} metalness={0.5} />
        </mesh>
      )}
      {/* Rolling leaf — slat curtain + bottom bar */}
      <group ref={leafRef}>
        {/* Curtain — white slat texture (rolls up with the leaf) */}
        {curtainGeo ? (
          <mesh geometry={curtainGeo} position={[0, 0, 0.03]}>
            <meshStandardMaterial map={slatTex} roughness={0.5} metalness={0.15} />
          </mesh>
        ) : (
          <mesh position={[0, 0, 0.015]}>
            <boxGeometry args={[ow, oh, 0.03]} />
            <meshStandardMaterial map={slatTex} roughness={0.5} metalness={0.15} />
          </mesh>
        )}
        {/* Bottom bar / seal */}
        <mesh position={[0, -oh / 2 + 0.035, 0.045]}>
          <boxGeometry args={[ow * 0.96, 0.045, 0.02]} />
          <meshStandardMaterial color={BOTTOM_BAR_COLOR} roughness={0.4} metalness={0.3} />
        </mesh>
      </group>
    </group>
  );
}
