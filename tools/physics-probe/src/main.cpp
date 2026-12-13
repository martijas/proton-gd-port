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
// Each case is its level opened in the editor and playtested. GJBaseGameLayer::update
// gets a fixed 1/240 s, so each frame is one physics step at the port's tick
// rate; processCommands (one call per physics step) feeds that step's inputs
// first and records the players after.

#include <Geode/Geode.hpp>
#include <Geode/modify/GJBaseGameLayer.hpp>
#include <Geode/modify/LevelEditorLayer.hpp>
#include <Geode/modify/MenuLayer.hpp>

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
};

struct Runner {
    bool loaded = false;
    bool active = false;
    bool quitWhenDone = true;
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
    std::string rows;
    std::vector<std::string> summary;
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
        R.cases.push_back(std::move(one));
    }
    if (R.cases.empty()) return;
    (void)utils::file::createDirectoryAll(runDir());
    R.active = true;
    log::info("Physics Probe: {} cases in run {}", R.cases.size(), R.runId);
}

void finishAll() {
    R.active = false;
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
        "{{\"name\":\"{}\",\"gd\":\"2.2091\",\"ticks\":{},\"deathTick\":{},\"deaths\":true,\"stepsPerUpdate\":{{{}}},"
        "\"columns\":[\"tick\",\"dt\",\"p1\",\"p2\"],\"rows\":[{}]}}",
        c.name, R.tick, R.deathTick, fmt::join(spu, ","), R.rows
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
    R.rows.clear();
    CCDirector::get()->replaceScene(LevelEditorLayer::scene(level, false));
}

// Between cases the editor is closed by going back to the main menu, and the
// next case opens from there a frame later. Opening the next editor straight
// over a playtesting one crashed the game: the old editor, released after the
// new one was made, cleared the game's pointer to the current editor, and the
// new one's playtest then read colours through it.
void leaveEditor() {
    if (auto editor = LevelEditorLayer::get()) {
        if (editor->m_playbackMode != PlaybackMode::Not) editor->onStopPlaytest();
    }
    R.betweenCases = true;
    CCDirector::get()->replaceScene(MenuLayer::scene(false));
}

bool playtesting(GJBaseGameLayer* layer) {
    auto editor = typeinfo_cast<LevelEditorLayer*>(layer);
    return editor && editor->m_playbackMode == PlaybackMode::Playing;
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
    // The editor's playtest never kills the player: GJBaseGameLayer's
    // destroyPlayer does nothing, and LevelEditorLayer only marks the hit
    // here. So the step this first happens on is where a real run would
    // have died, and the case ends there as a real run would. [2209
    // LevelEditorLayer::playerTookDamage @00881530; GJBaseGameLayer::
    // destroyPlayer @008813b8 is empty]
    void playerTookDamage(PlayerObject* player) {
        LevelEditorLayer::playerTookDamage(player);
        if (R.active && R.inCase && R.deathTick < 0) R.deathTick = R.tick;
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
        // Row t is the player as step t starts, before its presses: the
        // state after step t - 1. Recorded after the presses, a press's
        // velocity showed up a step before the player moved with it.
        auto p2 = m_gameState.m_isDualMode && m_player2 ? playerRow(m_player2) : std::string("null");
        if (!R.rows.empty()) R.rows += ",";
        R.rows += fmt::format("[{},{:.9f},{},{}]", R.tick, dt, playerRow(m_player1), p2);
        if (R.tick >= c.ticks || R.deathTick >= 0) {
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
