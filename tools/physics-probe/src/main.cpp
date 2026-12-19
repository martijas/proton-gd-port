// Physics Probe: plays the port's scripted physics cases in GD's editor and
// records the player after every physics step.
//
// Input: <save dir>/cases.json, written by the port (tools/physics/cases.ts):
//   { "runId": "...", "quitWhenDone": true,
//     "cases": [ { "name": "cube-tap", "level": "<header;objects;...>",
//                  "ticks": 480,
//                  "inputs": [ { "tick": 10, "down": true, "button": 1, "p1": true } ] } ] }
// Output: <save dir>/results/<runId>/<nnn>-<name>.json per case, then done.json.
// A run whose done.json exists is not played again.
//
// Each case is its level opened in the editor and playtested, or with
// "mode": "play" in cases.json, played as a level (PlayLayer) the way a
// player plays it, with deaths recorded but ignored. GJBaseGameLayer::update
// gets a fixed 1/240 s, so each frame is one physics step at the port's tick
// rate; processCommands (one call per physics step) feeds that step's inputs
// first and records the players after.

#include <Geode/Geode.hpp>
#include <Geode/modify/GJBaseGameLayer.hpp>
#include <Geode/modify/LevelEditorLayer.hpp>
#include <Geode/modify/MenuLayer.hpp>
#include <Geode/modify/PlayLayer.hpp>
#include <Geode/modify/PlayerObject.hpp>

#include <array>
#include <cmath>
#include <map>

using namespace geode::prelude;

namespace {

struct Input {
    int tick;
    bool down;
    int button;
    bool p1;
};

struct Case {
    std::string name;
    std::string level;
    int ticks;
    std::vector<Input> inputs;
    // Objects to record each step as well, found by object id and starting
    // position: {id, x, y}.
    std::vector<std::array<double, 3>> track;
};

struct Runner {
    bool loaded = false;
    bool active = false;
    bool quitWhenDone = true;
    // Played as a level (PlayLayer) instead of playtested in the editor.
    bool playMode = false;
    std::string runId;
    std::vector<Case> cases;
    size_t index = 0;

    // The case being played.
    bool awaitingEditor = false;
    bool inCase = false;
    bool betweenCases = false;
    int tick = 0;
    size_t nextInput = 0;
    int stepsThisUpdate = 0;
    std::map<int, int> stepsPerUpdate;
    int deathTick = -1;
    // [id, x, y, rotation] of the object that caused the first death in play mode, or null.
    std::string deathObject = "null";
    // The player check running when the game called destroyPlayer: which one
    // and the object it was testing, so a death with no object can be traced.
    std::string checking;
    std::string deathCheck = "null";
    std::string rows;
    std::vector<std::string> summary;
    // The case's tracked objects, found when its playtest starts (null for
    // one that wasn't found).
    std::vector<GameObject*> tracked;
    bool trackFound = false;

    // The player's own "Ignore damage" editor option (game variable 0009),
    // switched off for the run and put back when it ends.
    bool ignoreDamageSaved = false;
    bool savedIgnoreDamage = false;
};

Runner R;

asp::fs::Path saveDir() {
    return Mod::get()->getSaveDir();
}

asp::fs::Path runDir() {
    return saveDir() / "results" / R.runId;
}

int modeOf(PlayerObject* p) {
    if (p->m_isShip) return 1;
    if (p->m_isBall) return 2;
    if (p->m_isBird) return 3;
    if (p->m_isDart) return 4;
    if (p->m_isRobot) return 5;
    if (p->m_isSpider) return 6;
    if (p->m_isSwing) return 7;
    return 0;
}

// [x, y, yVelocity, rotation, onGround, upsideDown, mode, size, speed, dead, platformerXVelocity]
std::string playerRow(PlayerObject* p) {
    return fmt::format(
        "[{:.6f},{:.6f},{:.9f},{:.6f},{},{},{},{:.4f},{:.6f},{},{:.9f}]",
        p->m_position.x, p->m_position.y, p->m_yVelocity, p->getRotation(),
        p->m_isOnGround ? 1 : 0, p->m_isUpsideDown ? 1 : 0, modeOf(p),
        p->m_vehicleSize, p->m_playerSpeed, p->m_isDead ? 1 : 0, p->m_platformerXVelocity
    );
}

void startCase();
void leaveEditor();

void loadCases() {
    R.loaded = true;
    auto json = utils::file::readJson(saveDir() / "cases.json");
    if (!json) return;
    auto& root = json.unwrap();
    R.runId = root["runId"].asString().unwrapOr("run");
    R.quitWhenDone = root["quitWhenDone"].asBool().unwrapOr(true);
    R.playMode = root["mode"].asString().unwrapOr("editor") == "play";
    if (utils::file::readString(runDir() / "done.json")) {
        log::info("Physics Probe: run {} already done", R.runId);
        return;
    }
    for (auto const& c : root["cases"]) {
        Case one;
        one.name = c["name"].asString().unwrapOr("case");
        one.level = c["level"].asString().unwrapOr("");
        one.ticks = static_cast<int>(c["ticks"].asInt().unwrapOr(480));
        for (auto const& in : c["inputs"]) {
            one.inputs.push_back({
                static_cast<int>(in["tick"].asInt().unwrapOr(0)),
                in["down"].asBool().unwrapOr(true),
                static_cast<int>(in["button"].asInt().unwrapOr(1)),
                in["p1"].asBool().unwrapOr(true),
            });
        }
        for (auto const& t : c["track"]) {
            one.track.push_back({
                static_cast<double>(t["id"].asInt().unwrapOr(0)),
                t["x"].asDouble().unwrapOr(0),
                t["y"].asDouble().unwrapOr(0),
            });
        }
        R.cases.push_back(std::move(one));
    }
    if (R.cases.empty()) return;
    (void)utils::file::createDirectoryAll(runDir());
    R.active = true;
    // The editor's "Ignore damage" option (game variable 0009) has to be off
    // for any death to be seen. The editor copies it into the layer's
    // m_ignoreDamage and into a flag on each player that has no name in the
    // bindings (+0xbec in the 2.209 Android build). With it on, every kill
    // path skips its kill: a hazard never reaches playerTookDamage, and a
    // hazard slope is met as an ordinary slope. So nothing records the death,
    // and the physics differs from a real run's. It is switched off before
    // any editor opens, because the editor reads it when it makes its players.
    // [2209 LevelEditorLayer::updateOptions @00883e74; GJBaseGameLayer::
    //  createPlayer @00abae5c; GJBaseGameLayer::checkCollisions @00ae1c14
    //  (ignoreDamage skips destroyPlayer); PlayerObject::
    //  collidedWithSlopeInternal @00859f00 (LAB_0085ab0c)]
    auto gm = GameManager::get();
    log::info("Physics Probe: game variables before the run: 0009 (editor Ignore damage) {}, 0173 (Ignore Damage) {}",
        gm->getGameVariable("0009"), gm->getGameVariable("0173"));
    R.savedIgnoreDamage = gm->getGameVariable("0009");
    R.ignoreDamageSaved = true;
    gm->setGameVariable("0009", false);
    log::info("Physics Probe: {} cases in run {}", R.cases.size(), R.runId);
}

void finishAll() {
    R.active = false;
    if (R.ignoreDamageSaved) {
        GameManager::get()->setGameVariable("0009", R.savedIgnoreDamage);
        R.ignoreDamageSaved = false;
    }
    std::string done = fmt::format("{{\"runId\":\"{}\",\"gd\":\"2.2091\",\"cases\":[{}]}}", R.runId, fmt::join(R.summary, ","));
    (void)utils::file::writeString(runDir() / "done.json", done);
    log::info("Physics Probe: run {} finished", R.runId);
    if (R.quitWhenDone) utils::game::exit(false);
}

void endCase() {
    auto& c = R.cases[R.index];
    std::vector<std::string> spu;
    for (auto const& [steps, count] : R.stepsPerUpdate) spu.push_back(fmt::format("\"{}\":{}", steps, count));
    std::string out = fmt::format(
        "{{\"name\":\"{}\",\"gd\":\"2.2091\",\"ticks\":{},\"deathTick\":{},\"deathObject\":{},\"deathCheck\":{},\"deaths\":true,\"stepsPerUpdate\":{{{}}},"
        "\"columns\":[\"tick\",\"dt\",\"p1\",\"p2\",\"objects\",\"camera\"],\"rows\":[{}]}}",
        c.name, R.tick, R.deathTick, R.deathObject, R.deathCheck, fmt::join(spu, ","), R.rows
    );
    auto file = fmt::format("{:03}-{}.json", R.index, c.name);
    (void)utils::file::writeString(runDir() / file, out);
    R.summary.push_back(fmt::format("{{\"name\":\"{}\",\"file\":\"{}\",\"ticks\":{},\"deathTick\":{}}}", c.name, file, R.tick, R.deathTick));
    R.inCase = false;
    R.index++;
    leaveEditor();
}

void startCase() {
    if (R.index >= R.cases.size()) {
        finishAll();
        return;
    }
    auto& c = R.cases[R.index];
    auto level = GJGameLevel::create();
    level->m_levelName = c.name;
    level->m_levelString = ZipUtils::compressString(c.level, false, 0, 0);
    R.awaitingEditor = true;
    R.inCase = false;
    R.tick = 0;
    R.nextInput = 0;
    R.stepsPerUpdate.clear();
    R.deathTick = -1;
    R.deathObject = "null";
    R.deathCheck = "null";
    R.checking.clear();
    R.rows.clear();
    R.tracked.clear();
    R.trackFound = false;
    if (R.playMode) {
        // A level of the player's own, so nothing about it goes online.
        level->m_levelType = GJLevelType::Editor;
        CCDirector::get()->replaceScene(PlayLayer::scene(level, false));
    } else {
        CCDirector::get()->replaceScene(LevelEditorLayer::scene(level, false));
    }
}

// Between cases the editor is closed by going back to the main menu, and the
// next case opens from there a frame later. Opening the next editor straight
// over a playtesting one crashed the game: the old editor, released after the
// new one was made, cleared the game's pointer to the current editor, and the
// new one's playtest then read colours through it.
void leaveEditor() {
    if (auto play = PlayLayer::get()) {
        // Out of the level without its pause menu or end screen.
        play->stopAllActions();
        play->unscheduleAllSelectors();
    }
    if (auto editor = LevelEditorLayer::get()) {
        if (editor->m_playbackMode != PlaybackMode::Not) editor->onStopPlaytest();
    }
    R.betweenCases = true;
    CCDirector::get()->replaceScene(MenuLayer::scene(false));
}

// Whether this layer is the one playing the case: the editor's playtest, or
// in play mode the level itself.
bool playtesting(GJBaseGameLayer* layer) {
    if (R.playMode) return typeinfo_cast<PlayLayer*>(layer) != nullptr;
    auto editor = typeinfo_cast<LevelEditorLayer*>(layer);
    return editor && editor->m_playbackMode == PlaybackMode::Playing;
}

// Every death in the editor's playtest ends up setting the player's
// m_maybeIsColliding (+0x93c in the 2.209 Android build):
// - a hazard, or leaving the level's bounds: checkCollisions calls the
//   layer's destroyPlayer, which in the editor is GJBaseGameLayer's empty
//   one, then returns 1, and update then calls playerTookDamage, which sets
//   the flag;
// - a solid, slope or hazard slope met the wrong way, and being squeezed
//   between a floor and a ceiling: the player sets the flag itself instead
//   of calling destroyPlayer. It does that whenever m_maybeCanRunIntoBlocks
//   is set, and the game sets that for players that are not in a PlayLayer,
//   so for the editor's.
// update clears the flag at the start of each frame, and the editor's
// postUpdate, at the end of the frame, stops the playtest when it finds it
// set. So it is read twice: when the next step starts (processCommands),
// and at the end of the frame (postUpdate), before the editor sees it. The
// death is in the step before the one about to start: R.tick has already
// moved past the step that died. Then the flag is cleared, so the playtest
// runs on to the next processCommands, which ends the case as a real run
// would end.
// The hook on destroyPlayer cannot be used: GJBaseGameLayer's is inline on
// Windows and LevelEditorLayer has no destroyPlayer of its own.
// [2209 LevelEditorLayer::playerTookDamage @00881530; LevelEditorLayer::
//  postUpdate @00895810; GJBaseGameLayer::update @00ae5b48 (clears +0x93c,
//  calls playerTookDamage after checkCollisions returns 1); PlayerObject::
//  init @00861814 (+0x7b5 = !playLayer); PlayerObject::
//  collidedWithObjectInternal @00855430, collidedWithSlopeInternal
//  @00859f00, postCollision @0085bba0 (the kills that set +0x93c)]
void noteDeath(GJBaseGameLayer* layer) {
    bool hit = false;
    for (auto p : {layer->m_player1, layer->m_player2}) {
        if (!p || !p->m_maybeIsColliding) continue;
        if (p == layer->m_player2 && !layer->m_gameState.m_isDualMode) continue;
        hit = true;
        p->m_maybeIsColliding = false;
    }
    if (hit) log::info("Physics Probe: death flag at step {}", R.tick - 1);
    if (hit && R.deathTick < 0) R.deathTick = R.tick - 1;
}

} // namespace

class $modify(ProbeMenu, MenuLayer) {
    bool init() {
        if (!MenuLayer::init()) return false;
        if (!R.loaded) {
            loadCases();
            if (R.active) queueInMainThread([] { startCase(); });
        } else if (R.active && R.betweenCases) {
            // This menu is made while the old editor is still the running
            // scene; wait until the menu has replaced it.
            R.betweenCases = false;
            queueInMainThread([] { queueInMainThread([] { startCase(); }); });
        }
        return true;
    }
};

class $modify(ProbeEditor, LevelEditorLayer) {
    // The last step of the frame: see noteDeath.
    void postUpdate(float dt) {
        static bool announced = false;
        if (R.active && R.inCase && playtesting(this)) {
            if (!announced) {
                announced = true;
                log::info("Physics Probe: postUpdate hook runs");
            }
            noteDeath(this);
        }
        LevelEditorLayer::postUpdate(dt);
    }

    bool init(GJGameLevel* level, bool noUI) {
        if (!LevelEditorLayer::init(level, noUI)) return false;
        if (R.active && R.awaitingEditor) {
            R.awaitingEditor = false;
            R.inCase = true;
            Ref<LevelEditorLayer> self = this;
            queueInMainThread([self] { self->onPlaytest(); });
        }
        return true;
    }
};

class $modify(ProbeGame, GJBaseGameLayer) {
    void update(float dt) {
        if (R.active && R.playMode && R.awaitingEditor && typeinfo_cast<PlayLayer*>(this)) {
            R.awaitingEditor = false;
            R.inCase = true;
        }
        // The editor stops the playtest itself when it sees a death the
        // flag check missed: that is a death too, and the case ends there
        // instead of waiting for steps that never come.
        if (R.active && R.inCase && R.tick > 0 && !playtesting(this) && typeinfo_cast<LevelEditorLayer*>(this)) {
            log::info("Physics Probe: the playtest stopped at step {}", R.tick);
            if (R.deathTick < 0) R.deathTick = R.tick - 1;
            R.inCase = false;
            queueInMainThread([] { endCase(); });
        }
        if (!R.active || !R.inCase || !playtesting(this)) {
            GJBaseGameLayer::update(dt);
            return;
        }
        R.stepsThisUpdate = 0;
        GJBaseGameLayer::update(1.f / 240.f);
        R.stepsPerUpdate[R.stepsThisUpdate]++;
    }

    void processCommands(float dt, bool isHalfTick, bool isLastTick) {
        if (!R.active || !R.inCase || !playtesting(this)) {
            GJBaseGameLayer::processCommands(dt, isHalfTick, isLastTick);
            return;
        }
        auto& c = R.cases[R.index];
        // A death in the step before this one, earlier in the same frame.
        noteDeath(this);
        // Row t is the player as step t starts, before its presses: the
        // state after step t - 1. Recorded after the presses, a press's
        // velocity showed up a step before the player moved with it.
        auto p2 = m_gameState.m_isDualMode && m_player2 ? playerRow(m_player2) : std::string("null");
        if (!R.trackFound) {
            R.trackFound = true;
            // The nearest object with that id within 100 units: the editor
            // may already have moved it a little, and a level's y can be off
            // by the ground's offset.
            for (auto const& t : c.track) {
                GameObject* found = nullptr;
                double best = 100 * 100;
                for (auto obj : CCArrayExt<GameObject*>(m_objects)) {
                    if (obj->m_objectID != static_cast<int>(t[0])) continue;
                    auto pos = obj->getRealPosition();
                    double dx = pos.x - t[1], dy = pos.y - t[2];
                    if (dx * dx + dy * dy < best) {
                        best = dx * dx + dy * dy;
                        found = obj;
                    }
                }
                if (found) {
                    auto pos = found->getRealPosition();
                    log::info("Physics Probe: tracking object {} found at ({}, {})", t[0], pos.x, pos.y);
                } else {
                    log::warn("Physics Probe: no object {} near ({}, {})", t[0], t[1], t[2]);
                }
                R.tracked.push_back(found);
            }
            // Where the game puts the level's end, and the positions the
            // furthest object gives, to match the port's level length.
            if (R.playMode) {
                GameObject* furthest = nullptr;
                GameObject* farReal = nullptr;
                for (auto obj : CCArrayExt<GameObject*>(m_objects)) {
                    if (!furthest || obj->m_startPosition.x > furthest->m_startPosition.x) furthest = obj;
                    if (!farReal || obj->getRealPosition().x > farReal->getRealPosition().x) farReal = obj;
                }
                auto pl = typeinfo_cast<PlayLayer*>(this);
                log::info("Physics Probe: level length {:.4f}, end x {:.4f}, end portal x {:.4f}", m_levelLength,
                          pl ? pl->m_endXPosition : -1.f, pl && pl->m_endPortal ? pl->m_endPortal->getPositionX() : -1.f);
                // The point the player has to pass for the end to start, and
                // the scales that could divide its 300.
                if (pl && pl->m_endPortal) {
                    auto spawn = pl->m_endPortal->getSpawnPos();
                    auto gm = GameManager::get();
                    auto win = CCDirector::get()->getWinSize();
                    log::info("Physics Probe: end spawn ({:.4f}, {:.4f}); game layer scale {:.6f} ({:.6f}, {:.6f}); object layer scale {:.6f}; "
                              "content scale {:.6f}; win size {:.3f} x {:.3f}; camera zoom {:.6f}; gm game layer {}",
                              spawn.x, spawn.y, getScale(), getScaleX(), getScaleY(), m_objectLayer ? m_objectLayer->getScale() : -1.f,
                              CCDirector::get()->getContentScaleFactor(), win.width, win.height, m_gameState.m_cameraZoom,
                              gm->m_gameLayer == this ? "is this" : "other");
                }
                for (auto obj : {furthest, farReal}) {
                    if (!obj) continue;
                    auto pos = obj->getPosition();
                    auto real = obj->getRealPosition();
                    auto start = obj->getStartPos();
                    auto unmod = obj->getUnmodifiedPosition();
                    log::info("Physics Probe: furthest object {} start ({:.4f}, {:.4f}) position ({:.4f}, {:.4f}) real ({:.4f}, {:.4f}) "
                              "getStartPos ({:.4f}, {:.4f}) unmodified ({:.4f}, {:.4f}) rotation {:.2f}",
                              obj->m_objectID, obj->m_startPosition.x, obj->m_startPosition.y, pos.x, pos.y, real.x, real.y,
                              start.x, start.y, unmod.x, unmod.y, obj->getRotation());
                }
            }
        }
        std::vector<std::string> objs;
        for (auto obj : R.tracked) {
            // [x, y, group disabled, disabled, disabled2, activated, invisible, hide]:
            // what decides whether the game still tests the object.
            objs.push_back(obj ? fmt::format("[{:.6f},{:.6f},{},{},{},{},{},{}]", obj->getRealPosition().x, obj->getRealPosition().y,
                                             obj->m_isGroupDisabled ? 1 : 0, obj->m_isDisabled ? 1 : 0, obj->m_isDisabled2 ? 1 : 0,
                                             obj->m_isActivated ? 1 : 0, obj->m_isInvisible ? 1 : 0, obj->m_isHide ? 1 : 0)
                               : std::string("null"));
        }
        if (!R.rows.empty()) R.rows += ",";
        // The camera (bottom-left corner and zoom) as a sixth column.
        R.rows += fmt::format("[{},{:.9f},{},{},[{}],[{:.3f},{:.3f},{:.4f}]]", R.tick, dt, playerRow(m_player1), p2, fmt::join(objs, ","),
                              m_gameState.m_cameraPosition.x, m_gameState.m_cameraPosition.y, m_gameState.m_cameraZoom);
        if (R.tick >= c.ticks || (R.deathTick >= 0 && !R.playMode)) {
            R.inCase = false;
            queueInMainThread([] { endCase(); });
            GJBaseGameLayer::processCommands(dt, isHalfTick, isLastTick);
            return;
        }

        while (R.nextInput < c.inputs.size() && c.inputs[R.nextInput].tick <= R.tick) {
            auto const& in = c.inputs[R.nextInput++];
            this->handleButton(in.down, in.button, in.p1);
        }
        GJBaseGameLayer::processCommands(dt, isHalfTick, isLastTick);
        R.stepsThisUpdate++;
        R.tick++;
    }
};

// Notes which player check is running, and on which object, so a death the
// game reports without an object (a player's own collision code kills it)
// still says where it came from. Only in play mode, only during a case.
namespace {
std::string checkLabel(char const* fn, GameObject* object) {
    if (!object) return fmt::format("[\"{}\",null]", fn);
    auto pos = object->getRealPosition();
    return fmt::format("[\"{}\",{},{:.6f},{:.6f},{:.3f}]", fn, object->m_objectID, pos.x, pos.y, object->getRotation());
}
struct Checking {
    std::string saved;
    Checking(char const* fn, GameObject* object) : saved(R.checking) {
        if (R.active && R.inCase && R.playMode) R.checking = checkLabel(fn, object);
    }
    ~Checking() { R.checking = saved; }
};
}

class $modify(ProbePlayer, PlayerObject) {
    void collidedWithSlopeInternal(float dt, GameObject* object, bool forced) {
        Checking c("slope", object);
        PlayerObject::collidedWithSlopeInternal(dt, object, forced);
    }
    bool collidedWithObjectInternal(float dt, GameObject* object, cocos2d::CCRect rect, bool skipCheck) {
        Checking c("object", object);
        return PlayerObject::collidedWithObjectInternal(dt, object, rect, skipCheck);
    }
    bool preSlopeCollision(float dt, GameObject* object) {
        Checking c("preSlope", object);
        return PlayerObject::preSlopeCollision(dt, object);
    }
    void postCollision(float dt, bool betweenSteps) {
        Checking c("postCollision", nullptr);
        PlayerObject::postCollision(dt, betweenSteps);
    }
};

class $modify(ProbePlay, PlayLayer) {
    // In play mode a death is recorded (the first one, at the step it
    // happened in) and then ignored, so the case runs to its end the way the
    // port's noclip replay does. The anticheat spike PlayLayer kills at the
    // start is left alone, as noclip mods do.
    void destroyPlayer(PlayerObject* player, GameObject* object) {
        if (!R.active || !R.inCase || !R.playMode || (object && object == m_anticheatSpike)) {
            PlayLayer::destroyPlayer(player, object);
            return;
        }
        if (R.deathTick < 0) {
            R.deathTick = R.tick - 1;
            // What killed it, so a death the port misses can be traced to an object.
            if (object) {
                auto pos = object->getRealPosition();
                R.deathObject = fmt::format("[{},{:.6f},{:.6f},{:.3f}]", object->m_objectID, pos.x, pos.y, object->getRotation());
            }
            if (!R.checking.empty()) R.deathCheck = R.checking;
            log::info("Physics Probe: death at step {} (ignored), object {}, during {}", R.deathTick, R.deathObject, R.deathCheck);
        }
    }
};
