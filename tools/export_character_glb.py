"""Merge the Mixamo FBX downloads into the one GLB the game loads.

Run from the repo root with Blender headless:

  "<blender>" --background --factory-startup \
    --python tools/export_character_glb.py -- \
    --src assets/models/character --out public/models/character/character.glb

The idle download carries the skinned model; every other download only adds
one action. All actions are renamed to the game's state names, stashed as
muted NLA tracks on the one armature, and exported as named glTF animations
(`--export-animation-mode ACTIONS`). Geometry exports in the rest pose.
"""

import argparse
import sys
from pathlib import Path

import bpy

# Keys must equal the game's CharacterStateName set in src/config/character.ts.
STATE_FILES = {
    "idle": "idle.fbx",
    "forward": "run-forward.fbx",
    "backward": "walk-backward.fbx",
    "left": "strafe-left.fbx",
    "right": "strafe-right.fbx",
    "jump": "jump.fbx",
    "air": "fall.fbx",
    "landing": "land.fbx",
}


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--src", required=True, help="directory holding the eight FBX downloads")
    parser.add_argument("--out", required=True, help="GLB file to write")
    return parser.parse_args(argv)


def call_filtered(operator, **kwargs) -> None:
    """Call a bpy operator, dropping kwargs this Blender build does not know."""
    known = {prop.identifier for prop in operator.get_rna_type().properties}
    dropped = [name for name in kwargs if name not in known]
    for name in dropped:
        kwargs.pop(name)
    if dropped:
        print(f"note: blender build lacks {dropped}")
    operator(**kwargs)


def stash(action, armature, state: str) -> None:
    """Park `action` on `armature` as a muted NLA track so it survives the
    deletion of the armature it was imported on and is found by the exporter."""
    animation_data = armature.animation_data or armature.animation_data_create()
    track = animation_data.nla_tracks.new()
    track.name = state
    track.strips.new(name=state, start=int(action.frame_range[0]), action=action)
    track.mute = True


def main() -> None:
    args = parse_args()
    src = Path(args.src)
    out = Path(args.out)

    bpy.ops.wm.read_factory_settings(use_empty=True)

    armature = None
    renamed = []
    for state, filename in STATE_FILES.items():
        objects_before = set(bpy.data.objects)
        actions_before = set(bpy.data.actions)
        call_filtered(bpy.ops.import_scene.fbx, filepath=str(src / filename))

        new_objects = [obj for obj in bpy.data.objects if obj not in objects_before]
        new_actions = [action for action in bpy.data.actions if action not in actions_before]
        if len(new_actions) != 1:
            raise SystemExit(f"{filename}: expected one animation, found {len(new_actions)}")

        if armature is None:
            arms = [obj for obj in new_objects if obj.type == "ARMATURE"]
            if len(arms) != 1:
                raise SystemExit(f"{filename}: expected one armature, found {len(arms)}")
            armature = arms[0]
            armature.name = "CharacterRig"

        meshes = [obj for obj in new_objects if obj.type == "MESH"]
        if state == "idle" and not meshes:
            raise SystemExit("idle.fbx carries no skinned mesh; re-download it with With Skin")
        if state != "idle" and meshes:
            raise SystemExit(f"{filename} carries a mesh; re-download it with Without Skin")

        action = new_actions[0]
        action.name = state
        stash(action, armature, state)
        renamed.append(state)

        # Keep the armature (and, for idle, its skinned meshes); drop the rest
        # of the import, then purge the orphaned datablocks it leaves behind.
        keep = {armature, *meshes}
        for obj in new_objects:
            if obj not in keep:
                bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.orphans_purge(do_recursive=True)

    # The base node transforms must be the rest pose, so no action may be
    # active while the exporter evaluates the scene.
    armature.animation_data.action = None

    images = [image for image in bpy.data.images if image.source == "FILE"]
    if not images:
        print("warning: no texture came through the FBX import; the GLB will be untextured")

    out.parent.mkdir(parents=True, exist_ok=True)
    call_filtered(
        bpy.ops.export_scene.gltf,
        filepath=str(out),
        export_format="GLB",
        export_yup=True,
        export_animation_mode="ACTIONS",
        export_anim_single_armature=True,
        export_optimize_animation_size=True,
        export_skins=True,
        export_morph=False,
        export_extras=False,
    )

    print(f"animations: {sorted(renamed)}")
    print(f"bones: {len(armature.data.bones)}, images: {len(images)}")
    print(f"wrote {out} ({out.stat().st_size / 1e6:.2f} MB)")


main()
