# UR7e demo replays

Hand-guided demonstrations recorded with a low-cost data-collection arm, mapped to a Universal Robots UR7e and replayed open-loop. The page shows, for each trial, the data-collection arm's 3D model moving with the recorded joint angles next to synchronised camera views.

- **Part 1, spoon into test tube** (2026-11-23, test3): 10 trials, V7 arm. Side view, wrist camera and tube close-up of the UR7e replay. Data and clips copied from [ur7e-replay-test3](https://github.com/EarphoneKiller-hub/ur7e-replay-test3).
- **Part 2, red block into slot** (2026-12-14): 4 episodes, V7(1) arm with XM430 gripper. UR7e replay video and the wrist camera of the data collection.

## Pages

| File | Content |
|---|---|
| `index.html` | both parts, top to bottom (the GitHub Pages site) |
| `test3.html` | part 1 alone |
| `redblock.html` | part 2 alone |
| `viewer.js` | the replay viewer: trial tabs, three.js arm model, synced videos, playback bar |
| `test3/`, `redblock/` | `data/scene.js` (meshes and kinematic trees), `data/trials.js` (per-trial joint paths and time map), `clips/` (H.264 MP4) |

The page is static. Serve the folder with any web server (`python3 -m http.server`); the 3D view loads three.js 0.160.0 from cdn.jsdelivr.net.

## Part 2: how the views are synchronised

- Episodes 1–4 on the page are recorded episodes 1, 3, 5 and 9 of the ten 12-14 bags (`arm2_gripper_replay`), and groups 1, 3, 5 and 9 of `UR7e_by_group.mp4` (cut with `timecodes.csv`). The video's group badge is removed with ffmpeg `delogo`.
- The UR replay ran each trajectory in three segments, holding before the gripper closes on the block and before it opens (`--pause-at` times in `RUN_fixed1214.md`). The map from clip time to demonstration time was fitted per episode by matching the clip's motion energy against the motion predicted from the bag's joint and gripper angles, using the replay script's own segment and easing model. Fitted freely, the time scale came out 2.005, 2.017 and 1.998 video seconds per demonstration second (episodes 1, 2, 4), so it is fixed at 2.0 (replay at half speed); correlation 0.86–0.95.
- The wrist-camera video is re-rendered on the clip's timeline from the bag's compressed images, and the 3D model is driven by `/arm2/joint_states` through the same map, so both hold while the UR is paused.
- The 3D model uses `Arm_V7_1.urdf` with the Rev4 gripper mesh at the end effector. The gripper's jaws follow `/arm2/gripper_state` (the XM430 servo, logged separately from the arm encoders): the STL is split into the body and the two rack-and-finger parts, and the pad gap is taken as linear in the servo angle, from 0 mm at 0° to the 88.1 mm drawn in the STL at 144° (fully open). This is approximate; at the recorded holding angle of about 62° it gives a 38 mm gap. Between grasp and release (found from the gripper angle; it matches the replay's pause times) a red block of that width, 38 × 70 mm otherwise and approximate, is drawn between the pads. The translucent UR7e overlay is the analytic IK (branch 0) of the same end-effector pose with arm2's base at (141.4, 70.7, 23) mm and 45° in the UR base frame, as in the replay export. Both grippers coincide.
