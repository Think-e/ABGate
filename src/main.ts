import * as THREE from 'three'
import { Engine } from './core/Engine'
import { input } from './core/InputManager'
import { Player } from './entities/Player'
import { ThirdPersonCamera } from './entities/ThirdPersonCamera'

const engine = Engine.getInstance()
input.init()
const scene = engine.getScene()
const camera = engine.getCamera()
scene.background = new THREE.Color(0x87ceeb)

const ambientLight = new THREE.AmbientLight(0xffffff, 0.4)
scene.add(ambientLight)

const directionalLight = new THREE.DirectionalLight(0xffffff, 1)
directionalLight.position.set(5, 10, 7)
scene.add(directionalLight)

const gridHelper = new THREE.GridHelper(10, 10)
scene.add(gridHelper)

const playerRef: { current?: Player } = {}
const spawnPosition = new THREE.Vector3(0, 1, 0)
const cameraController = new ThirdPersonCamera(engine, camera, {
  get position() {
    return playerRef.current?.position ?? spawnPosition
  },
})
playerRef.current = new Player(engine, cameraController)
engine.start()
