(() => {
  "use strict";

  const STORAGE_KEY = "what-to-eat.dishes.v1";
  const WEEKLY_HISTORY_KEY = "what-to-eat.weekly-history.v1";
  const DELETED_DISHES_KEY = "what-to-eat.deleted-dishes.v1";
  const MAX_DISHES = 24;
  const MAX_DELETED_DISHES = 48;
  const MAX_NAME_LENGTH = 20;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const PALETTE = [
    "#f4c45e",
    "#ef9b7e",
    "#e9bca4",
    "#f1d38e",
    "#e98468",
    "#b9c9a2",
    "#f2ab61",
    "#d5c1df",
  ];
  const DEFAULT_NAMES = [
    "番茄炒蛋",
    "红烧肉",
    "宫保鸡丁",
    "鱼香肉丝",
    "麻婆豆腐",
    "清炒时蔬",
    "饺子",
    "面条",
  ];

  const elements = {
    appShell: document.querySelector("#appShell"),
    wheel: document.querySelector("#wheel"),
    wheelRotor: document.querySelector("#wheelRotor"),
    wheelDishCount: document.querySelector("#wheelDishCount"),
    menuDishCount: document.querySelector("#menuDishCount"),
    weeklyNoteText: document.querySelector("#weeklyNoteText"),
    wheelHint: document.querySelector("#wheelHint"),
    spinButton: document.querySelector("#spinButton"),
    addDishForm: document.querySelector("#addDishForm"),
    dishInput: document.querySelector("#dishInput"),
    addDishButton: document.querySelector("#addDishButton"),
    formMessage: document.querySelector("#formMessage"),
    dishList: document.querySelector("#dishList"),
    deletedSection: document.querySelector("#deletedSection"),
    deletedList: document.querySelector("#deletedList"),
    deletedCount: document.querySelector("#deletedCount"),
    storageNote: document.querySelector("#storageNote"),
    menuFooter: document.querySelector(".menu-footer"),
    resultOverlay: document.querySelector("#resultOverlay"),
    resultCard: document.querySelector("#resultCard"),
    resultDish: document.querySelector("#resultDish"),
    closeResultButton: document.querySelector("#closeResultButton"),
    confirmDishButton: document.querySelector("#confirmDishButton"),
    spinAgainButton: document.querySelector("#spinAgainButton"),
  };

  const state = {
    dishes: [],
    deletedDishes: [],
    weekStart: null,
    weeklyEatenIds: new Set(),
    currentResultDishId: null,
    spinning: false,
    rotation: 0,
    storageAvailable: true,
    resultOpen: false,
    resultTimer: null,
    spinTimer: null,
    tickFrame: null,
    audioContext: null,
    lastTickTime: 0,
  };

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  function createId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }

    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      const values = window.crypto.getRandomValues(new Uint32Array(2));
      return `${Date.now().toString(36)}-${values[0].toString(36)}${values[1].toString(36)}`;
    }

    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function createDish(name) {
    return { id: createId(), name };
  }

  function normalizeName(value) {
    return value.trim().replace(/\s+/g, " ");
  }

  function comparableName(value) {
    return value.toLocaleLowerCase("zh-CN");
  }

  function characterLength(value) {
    return Array.from(value).length;
  }

  function getWeekStartKey(date = new Date()) {
    const mondayOffset = (date.getDay() + 6) % 7;
    const monday = new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate() - mondayOffset,
    );
    const year = monday.getFullYear();
    const month = String(monday.getMonth() + 1).padStart(2, "0");
    const day = String(monday.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function isWeeklyEaten(dishId) {
    return state.weeklyEatenIds.has(dishId);
  }

  function getAvailableDishes() {
    return state.dishes.filter((dish) => !isWeeklyEaten(dish.id));
  }

  function ensureCurrentWeek() {
    const currentWeekStart = getWeekStartKey();
    if (state.weekStart === currentWeekStart) {
      return false;
    }

    state.weekStart = currentWeekStart;
    state.weeklyEatenIds.clear();
    saveWeeklyHistory();
    return true;
  }

  function loadWeeklyHistory() {
    state.weekStart = getWeekStartKey();
    let rawValue = null;

    try {
      rawValue = window.localStorage.getItem(WEEKLY_HISTORY_KEY);
    } catch {
      state.storageAvailable = false;
    }

    if (rawValue === null) {
      saveWeeklyHistory();
      return;
    }

    try {
      const parsed = JSON.parse(rawValue);
      if (
        parsed &&
        parsed.weekStart === state.weekStart &&
        Array.isArray(parsed.dishIds)
      ) {
        const existingIds = new Set(state.dishes.map((dish) => dish.id));
        state.weeklyEatenIds = new Set(
          parsed.dishIds.filter(
            (dishId) =>
              typeof dishId === "string" && existingIds.has(dishId),
          ),
        );
      } else {
        state.weeklyEatenIds.clear();
        saveWeeklyHistory();
      }
    } catch {
      state.weeklyEatenIds.clear();
      saveWeeklyHistory();
    }
  }

  function saveWeeklyHistory() {
    try {
      window.localStorage.setItem(
        WEEKLY_HISTORY_KEY,
        JSON.stringify({
          weekStart: state.weekStart || getWeekStartKey(),
          dishIds: [...state.weeklyEatenIds],
        }),
      );
      state.storageAvailable = true;
    } catch {
      state.storageAvailable = false;
    }
    updateStorageIndicator();
  }

  function loadDeletedDishes() {
    let rawValue = null;

    try {
      rawValue = window.localStorage.getItem(DELETED_DISHES_KEY);
    } catch {
      state.storageAvailable = false;
    }

    if (rawValue === null) {
      state.deletedDishes = [];
      return;
    }

    try {
      const parsed = JSON.parse(rawValue);
      if (!Array.isArray(parsed)) {
        throw new Error("已删除菜品数据不是列表");
      }

      const seen = new Set();
      state.deletedDishes = parsed
        .filter(
          (item) =>
            item &&
            typeof item.name === "string" &&
            typeof item.deletedAt === "string",
        )
        .map((item) => ({
          id:
            typeof item.id === "string" && item.id.trim()
              ? item.id
              : createId(),
          name: normalizeName(item.name),
          deletedAt: item.deletedAt,
        }))
        .filter((item) => {
          if (!item.name || characterLength(item.name) > MAX_NAME_LENGTH) {
            return false;
          }
          const key = comparableName(item.name);
          if (seen.has(key)) {
            return false;
          }
          seen.add(key);
          return true;
        })
        .slice(0, MAX_DELETED_DISHES);
    } catch {
      state.deletedDishes = [];
    }
  }

  function saveDeletedDishes() {
    try {
      window.localStorage.setItem(
        DELETED_DISHES_KEY,
        JSON.stringify(state.deletedDishes),
      );
      state.storageAvailable = true;
    } catch {
      state.storageAvailable = false;
    }
    updateStorageIndicator();
  }

  function rememberDeletedDish(dish) {
    state.deletedDishes = [
      {
        id: dish.id,
        name: dish.name,
        deletedAt: new Date().toISOString(),
      },
      ...state.deletedDishes.filter(
        (item) => comparableName(item.name) !== comparableName(dish.name),
      ),
    ].slice(0, MAX_DELETED_DISHES);
    saveDeletedDishes();
  }

  function loadDishes() {
    let rawValue = null;

    try {
      rawValue = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      state.storageAvailable = false;
    }

    if (rawValue === null) {
      state.dishes = DEFAULT_NAMES.map(createDish);
      saveDishes();
      return;
    }

    try {
      const parsed = JSON.parse(rawValue);
      if (!Array.isArray(parsed)) {
        throw new Error("菜单数据不是列表");
      }

      const seen = new Set();
      state.dishes = parsed
        .filter((item) => item && typeof item.name === "string")
        .map((item) => ({
          id:
            typeof item.id === "string" && item.id.trim() ? item.id : createId(),
          name: normalizeName(item.name),
        }))
        .filter((item) => {
          if (!item.name || characterLength(item.name) > MAX_NAME_LENGTH) {
            return false;
          }
          const key = comparableName(item.name);
          if (seen.has(key)) {
            return false;
          }
          seen.add(key);
          return true;
        })
        .slice(0, MAX_DISHES);
    } catch {
      state.dishes = DEFAULT_NAMES.map(createDish);
      saveDishes();
      window.setTimeout(() => {
        showFormMessage("之前的菜单数据无法读取，已恢复为默认家常菜。", "error");
      }, 0);
    }
  }

  function saveDishes() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.dishes));
      state.storageAvailable = true;
    } catch {
      state.storageAvailable = false;
    }
    updateStorageIndicator();
  }

  function updateStorageIndicator() {
    elements.menuFooter.classList.toggle("is-warning", !state.storageAvailable);
    elements.storageNote.textContent = state.storageAvailable
      ? "修改后会自动保存"
      : "当前无法保存，刷新后菜单可能丢失";
  }

  function segmentColor(index, count) {
    let paletteIndex = index % PALETTE.length;

    // Keep the first and last adjacent wedges visually distinct.
    if (count > 1 && index === count - 1 && paletteIndex === 0) {
      paletteIndex = 1;
    }

    return PALETTE[paletteIndex];
  }

  function polarPoint(radius, angleDegrees) {
    const radians = (angleDegrees * Math.PI) / 180;
    return {
      x: 300 + radius * Math.cos(radians),
      y: 300 + radius * Math.sin(radians),
    };
  }

  function describeArc(startAngle, endAngle) {
    const start = polarPoint(278, startAngle);
    const end = polarPoint(278, endAngle);
    const largeArc = endAngle - startAngle > 180 ? 1 : 0;

    return [
      "M 300 300",
      `L ${start.x.toFixed(3)} ${start.y.toFixed(3)}`,
      `A 278 278 0 ${largeArc} 1 ${end.x.toFixed(3)} ${end.y.toFixed(3)}`,
      "Z",
    ].join(" ");
  }

  function createSvgElement(tagName, attributes = {}) {
    const element = document.createElementNS(SVG_NS, tagName);
    Object.entries(attributes).forEach(([name, value]) => {
      element.setAttribute(name, String(value));
    });
    return element;
  }

  function splitLabel(name) {
    const characters = Array.from(name);
    if (characters.length <= 4) {
      return [name];
    }

    const splitAt = Math.ceil(characters.length / 2);
    return [
      characters.slice(0, splitAt).join(""),
      characters.slice(splitAt).join(""),
    ];
  }

  function addWheelLabel(svg, name, angle, fontSize) {
    const labelRadius = 165;
    const point = polarPoint(labelRadius, angle);
    const normalizedAngle = ((angle % 360) + 360) % 360;
    const readableRotation =
      angle + (normalizedAngle > 90 && normalizedAngle < 270 ? 180 : 0);
    const lines = splitLabel(name);
    const text = createSvgElement("text", {
      x: point.x.toFixed(3),
      y: point.y.toFixed(3),
      "text-anchor": "middle",
      "dominant-baseline": "middle",
      transform: `rotate(${readableRotation.toFixed(3)} ${point.x.toFixed(3)} ${point.y.toFixed(3)})`,
      fill: "#3f3027",
      "font-size": fontSize,
      "font-weight": "700",
      "font-family":
        '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
      "letter-spacing": "0.04em",
      "paint-order": "stroke",
      stroke: "rgba(255, 253, 249, 0.68)",
      "stroke-width": "2.8",
      "stroke-linejoin": "round",
    });

    if (lines.length === 1) {
      text.textContent = lines[0];
    } else {
      const lineHeight = fontSize * 1.12;
      lines.forEach((line, index) => {
        const tspan = createSvgElement("tspan", {
          x: point.x.toFixed(3),
          dy: index === 0 ? `${(-lineHeight / 2).toFixed(2)}` : `${lineHeight.toFixed(2)}`,
        });
        tspan.textContent = line;
        text.appendChild(tspan);
      });
    }

    svg.appendChild(text);
  }

  function renderWheel() {
    elements.wheel.replaceChildren();
    const wheelDishes = getAvailableDishes();

    const backdrop = createSvgElement("circle", {
      cx: 300,
      cy: 300,
      r: 289,
      fill: "#fffaf2",
      stroke: "rgba(86, 57, 38, 0.09)",
      "stroke-width": 2,
    });
    elements.wheel.appendChild(backdrop);

    if (wheelDishes.length === 0) {
      const emptyWheel = createSvgElement("circle", {
        cx: 300,
        cy: 300,
        r: 278,
        fill: "#f2e5d4",
        stroke: "rgba(105, 72, 50, 0.13)",
        "stroke-width": 2,
        "stroke-dasharray": "8 9",
      });
      elements.wheel.appendChild(emptyWheel);
    } else if (wheelDishes.length === 1) {
      const singleSector = createSvgElement("circle", {
        cx: 300,
        cy: 300,
        r: 278,
        fill: PALETTE[0],
      });
      elements.wheel.appendChild(singleSector);
      addWheelLabel(elements.wheel, wheelDishes[0].name, -90, 18);
    } else {
      const angleStep = 360 / wheelDishes.length;
      const labels = wheelDishes.map((dish) => splitLabel(dish.name));
      const maxLineLength = Math.max(
        ...labels.flat().map((line) => Math.max(1, characterLength(line))),
      );
      const baseFontSize =
        wheelDishes.length <= 8
          ? 18
          : wheelDishes.length <= 12
            ? 16
            : wheelDishes.length <= 18
              ? 14
              : 12;
      const fontSize = Math.max(
        8,
        Math.min(baseFontSize, Math.floor(155 / maxLineLength)),
      );

      wheelDishes.forEach((dish, index) => {
        const startAngle = -90 + index * angleStep;
        const endAngle = startAngle + angleStep;
        const sector = createSvgElement("path", {
          d: describeArc(startAngle, endAngle),
          fill: segmentColor(index, wheelDishes.length),
          stroke: "rgba(255, 253, 249, 0.88)",
          "stroke-width": 2.2,
          "stroke-linejoin": "round",
        });
        elements.wheel.appendChild(sector);

        addWheelLabel(
          elements.wheel,
          dish.name,
          startAngle + angleStep / 2,
          fontSize,
        );
      });
    }

    const outerRing = createSvgElement("circle", {
      cx: 300,
      cy: 300,
      r: 278,
      fill: "none",
      stroke: "rgba(82, 48, 30, 0.22)",
      "stroke-width": 5,
    });
    const centerRing = createSvgElement("circle", {
      cx: 300,
      cy: 300,
      r: 64,
      fill: "#fffaf2",
      stroke: "rgba(85, 53, 35, 0.1)",
      "stroke-width": 2,
    });
    elements.wheel.append(outerRing, centerRing);

    elements.wheelRotor.style.transform = `rotate(${state.rotation}deg)`;
    elements.wheel.setAttribute(
      "aria-label",
      `今天晚上吃什么转盘，共 ${wheelDishes.length} 道可转菜品`,
    );
  }

  function renderDishList() {
    elements.dishList.replaceChildren();

    if (state.dishes.length === 0) {
      const emptyItem = document.createElement("li");
      emptyItem.className = "empty-state";

      const icon = document.createElement("span");
      icon.className = "empty-state-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "＋";

      const title = document.createElement("strong");
      title.textContent = "菜单还是空的";

      const description = document.createElement("span");
      description.textContent = "先加上家人想吃的菜，再让转盘替你做决定。";

      emptyItem.append(icon, title, description);
      elements.dishList.appendChild(emptyItem);
      return;
    }

    const availableDishes = getAvailableDishes();
    const availableIndexById = new Map(
      availableDishes.map((dish, index) => [dish.id, index]),
    );
    const orderedDishes = state.dishes
      .map((dish, index) => ({ dish, index }))
      .sort((left, right) => {
        const leftEaten = isWeeklyEaten(left.dish.id) ? 1 : 0;
        const rightEaten = isWeeklyEaten(right.dish.id) ? 1 : 0;
        return leftEaten - rightEaten || left.index - right.index;
      });

    orderedDishes.forEach(({ dish }) => {
      const eaten = isWeeklyEaten(dish.id);
      const item = document.createElement("li");
      item.className = "dish-item";
      item.classList.toggle("is-eaten", eaten);

      const swatch = document.createElement("span");
      swatch.className = "dish-swatch";
      swatch.style.backgroundColor = eaten
        ? "#c9bdb2"
        : segmentColor(
            availableIndexById.get(dish.id),
            availableDishes.length,
          );
      swatch.setAttribute("aria-hidden", "true");

      const name = document.createElement("span");
      name.className = "dish-name";
      name.textContent = dish.name;
      name.title = dish.name;

      const status = document.createElement("span");
      if (eaten) {
        status.className = "dish-status";
        status.textContent = "本周已吃";
      }

      const deleteButton = document.createElement("button");
      deleteButton.className = "delete-button";
      deleteButton.type = "button";
      deleteButton.dataset.dishId = dish.id;
      deleteButton.setAttribute("aria-label", `删除 ${dish.name}`);
      deleteButton.disabled = state.spinning;

      const deleteIcon = document.createElement("span");
      deleteIcon.setAttribute("aria-hidden", "true");
      deleteButton.appendChild(deleteIcon);

      item.append(swatch, name);
      if (eaten) {
        const restoreButton = document.createElement("button");
        restoreButton.className = "restore-button";
        restoreButton.type = "button";
        restoreButton.dataset.dishId = dish.id;
        restoreButton.textContent = "恢复";
        restoreButton.setAttribute(
          "aria-label",
          `取消本周已吃，将 ${dish.name} 恢复到转盘`,
        );
        restoreButton.disabled = state.spinning;

        item.appendChild(status);
        item.appendChild(restoreButton);
      }
      item.appendChild(deleteButton);
      elements.dishList.appendChild(item);
    });
  }

  function deletedDateLabel(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "";
    }

    const today = new Date();
    if (
      date.getFullYear() === today.getFullYear() &&
      date.getMonth() === today.getMonth() &&
      date.getDate() === today.getDate()
    ) {
      return "今天";
    }

    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }

  function renderDeletedDishes() {
    const hasDeletedDishes = state.deletedDishes.length > 0;
    elements.deletedSection.hidden = !hasDeletedDishes;
    elements.deletedCount.textContent = String(state.deletedDishes.length);
    elements.deletedList.replaceChildren();

    if (!hasDeletedDishes) {
      return;
    }

    state.deletedDishes.forEach((dish) => {
      const item = document.createElement("li");
      item.className = "deleted-item";

      const details = document.createElement("span");
      details.className = "deleted-details";

      const name = document.createElement("span");
      name.className = "deleted-name";
      name.textContent = dish.name;
      name.title = dish.name;

      const date = document.createElement("span");
      date.className = "deleted-date";
      date.textContent = deletedDateLabel(dish.deletedAt);

      const restoreButton = document.createElement("button");
      restoreButton.className = "restore-deleted-button";
      restoreButton.type = "button";
      restoreButton.dataset.deletedId = dish.id;
      restoreButton.textContent = "恢复";
      restoreButton.setAttribute("aria-label", `恢复已删除的 ${dish.name}`);
      restoreButton.disabled = state.spinning;

      details.append(name, date);
      item.append(details, restoreButton);
      elements.deletedList.appendChild(item);
    });
  }

  function updateControls() {
    const dishCount = state.dishes.length;
    const availableDishes = getAvailableDishes();
    const availableCount = availableDishes.length;
    const eatenCount = dishCount - availableCount;
    const canSpin = availableCount >= 2 && !state.spinning;

    elements.spinButton.disabled = !canSpin;
    elements.dishInput.disabled = state.spinning;
    elements.addDishButton.disabled = state.spinning;
    elements.wheelDishCount.textContent =
      eatenCount > 0 ? `${availableCount} 道可转` : `${dishCount} 道菜`;
    elements.menuDishCount.textContent = `${dishCount} / ${MAX_DISHES}`;
    elements.weeklyNoteText.textContent =
      eatenCount > 0
        ? `本周已吃 ${eatenCount} 道，转盘会避开它们，周一自动恢复`
        : "转盘会避开本周吃过的菜，周一自动恢复";

    elements.dishList.querySelectorAll(".delete-button").forEach((button) => {
      button.disabled = state.spinning;
    });
    elements.deletedList
      .querySelectorAll(".restore-deleted-button")
      .forEach((button) => {
        button.disabled = state.spinning;
      });

    if (state.spinning) {
      elements.wheelHint.textContent = "转盘正在替你做决定…";
    } else if (availableCount < 2) {
      if (dishCount === 0) {
        elements.wheelHint.textContent = "先添加至少 2 道菜，转盘才能开始转动。";
      } else if (availableCount === 0) {
        elements.wheelHint.textContent =
          "这周的菜都吃过啦，周一会自动恢复。也可以再添几道新菜。";
      } else if (eatenCount > 0) {
        elements.wheelHint.textContent =
          "本周只剩 1 道没吃，添加一道新菜就能继续转。";
      } else {
        elements.wheelHint.textContent = "再添加 1 道菜，就可以开始转动啦。";
      }
    } else {
      elements.wheelHint.textContent = "点击中间的「转」，把选择交给好运。";
    }
  }

  function renderAll() {
    renderWheel();
    renderDishList();
    renderDeletedDishes();
    updateControls();
  }

  function showFormMessage(message, type = "") {
    elements.formMessage.textContent = message;
    elements.formMessage.classList.toggle("is-error", type === "error");
    elements.formMessage.classList.toggle("is-success", type === "success");
    elements.dishInput.setAttribute(
      "aria-invalid",
      type === "error" ? "true" : "false",
    );
  }

  function addDish(name) {
    state.dishes.push(createDish(name));
    state.deletedDishes = state.deletedDishes.filter(
      (item) => comparableName(item.name) !== comparableName(name),
    );
    saveDishes();
    saveDeletedDishes();
    renderAll();
  }

  function handleAddDish(event) {
    event.preventDefault();

    if (state.spinning) {
      return;
    }

    if (ensureCurrentWeek()) {
      renderAll();
    }
    const name = normalizeName(elements.dishInput.value);

    if (!name) {
      showFormMessage("先写下一道想吃的菜吧。", "error");
      elements.dishInput.focus();
      return;
    }

    if (characterLength(name) > MAX_NAME_LENGTH) {
      showFormMessage(`菜名最多 ${MAX_NAME_LENGTH} 个字。`, "error");
      elements.dishInput.focus();
      return;
    }

    if (state.dishes.some((dish) => comparableName(dish.name) === comparableName(name))) {
      showFormMessage("这道菜已经在菜单里啦。", "error");
      elements.dishInput.select();
      return;
    }

    if (state.dishes.length >= MAX_DISHES) {
      showFormMessage(`最多添加 ${MAX_DISHES} 道菜，先删掉一道再试试。`, "error");
      return;
    }

    addDish(name);
    elements.dishInput.value = "";
    showFormMessage(`已添加「${name}」。`, "success");
    elements.dishInput.focus();
  }

  function handleDeleteDish(event) {
    const button = event.target.closest(".delete-button");
    if (!button || state.spinning) {
      return;
    }

    const dish = state.dishes.find((item) => item.id === button.dataset.dishId);
    if (!dish) {
      return;
    }

    rememberDeletedDish(dish);
    state.dishes = state.dishes.filter((item) => item.id !== dish.id);
    state.weeklyEatenIds.delete(dish.id);
    saveDishes();
    saveWeeklyHistory();
    renderAll();
    elements.deletedSection.open = true;
    showFormMessage(`已删除「${dish.name}」。`);
    elements.dishInput.focus();
  }

  function handleRestoreDish(event) {
    const button = event.target.closest(".restore-button");
    if (!button || state.spinning) {
      return;
    }

    const dish = state.dishes.find((item) => item.id === button.dataset.dishId);
    if (!dish || !isWeeklyEaten(dish.id)) {
      return;
    }

    state.weeklyEatenIds.delete(dish.id);
    saveWeeklyHistory();
    renderAll();
    showFormMessage(`已将「${dish.name}」恢复到转盘。`, "success");
    elements.dishInput.focus();
  }

  function handleRestoreDeletedDish(event) {
    const button = event.target.closest(".restore-deleted-button");
    if (!button || state.spinning) {
      return;
    }

    const deletedDish = state.deletedDishes.find(
      (item) => item.id === button.dataset.deletedId,
    );
    if (!deletedDish) {
      return;
    }

    if (state.dishes.length >= MAX_DISHES) {
      showFormMessage(`菜单已有 ${MAX_DISHES} 道菜，先删掉一道再恢复。`, "error");
      return;
    }

    if (
      state.dishes.some(
        (dish) => comparableName(dish.name) === comparableName(deletedDish.name),
      )
    ) {
      showFormMessage("菜单里已经有这道菜啦。", "error");
      return;
    }

    state.dishes.push({
      id: deletedDish.id,
      name: deletedDish.name,
    });
    state.weeklyEatenIds.delete(deletedDish.id);
    state.deletedDishes = state.deletedDishes.filter(
      (item) => item.id !== deletedDish.id,
    );
    saveDishes();
    saveWeeklyHistory();
    saveDeletedDishes();
    renderAll();
    showFormMessage(`已恢复「${deletedDish.name}」。`, "success");
    elements.dishInput.focus();
  }

  function secureRandomIndex(length) {
    if (
      window.crypto &&
      typeof window.crypto.getRandomValues === "function" &&
      length > 0
    ) {
      const maxUint32 = 0x100000000;
      const limit = Math.floor(maxUint32 / length) * length;
      const values = new Uint32Array(1);

      do {
        window.crypto.getRandomValues(values);
      } while (values[0] >= limit);

      return values[0] % length;
    }

    return Math.floor(Math.random() * length);
  }

  function getAudioContext() {
    if (state.audioContext) {
      return state.audioContext;
    }

    const AudioContextClass =
      window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      return null;
    }

    try {
      state.audioContext = new AudioContextClass();
    } catch {
      state.audioContext = null;
    }

    return state.audioContext;
  }

  function unlockAudio() {
    const audioContext = getAudioContext();
    if (audioContext && audioContext.state === "suspended") {
      audioContext.resume().catch(() => {});
    }
    return audioContext;
  }

  function playWheelTick(audioContext = unlockAudio()) {
    if (!audioContext || audioContext.state !== "running") {
      return;
    }

    const now = audioContext.currentTime;
    const masterGain = audioContext.createGain();
    const filter = audioContext.createBiquadFilter();
    const highClick = audioContext.createOscillator();
    const lowClick = audioContext.createOscillator();

    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1450, now);
    filter.Q.setValueAtTime(1.15, now);

    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.exponentialRampToValueAtTime(0.055, now + 0.0015);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);

    highClick.type = "triangle";
    highClick.frequency.setValueAtTime(1450, now);
    highClick.frequency.exponentialRampToValueAtTime(720, now + 0.025);

    lowClick.type = "sine";
    lowClick.frequency.setValueAtTime(240, now);
    lowClick.frequency.exponentialRampToValueAtTime(155, now + 0.028);

    const lowGain = audioContext.createGain();
    lowGain.gain.setValueAtTime(0.2, now);

    highClick.connect(filter);
    filter.connect(masterGain);
    lowClick.connect(lowGain);
    lowGain.connect(masterGain);
    masterGain.connect(audioContext.destination);

    highClick.start(now);
    lowClick.start(now);
    highClick.stop(now + 0.04);
    lowClick.stop(now + 0.04);
  }

  function currentWheelRotation() {
    const transform = window.getComputedStyle(elements.wheelRotor).transform;
    if (!transform || transform === "none") {
      return 0;
    }

    const matrix = transform.match(/^matrix\((.+)\)$/);
    if (!matrix) {
      return 0;
    }

    const values = matrix[1].split(",").map(Number);
    return (Math.atan2(values[1], values[0]) * 180) / Math.PI;
  }

  function stopWheelTicks() {
    if (state.tickFrame !== null) {
      window.cancelAnimationFrame(state.tickFrame);
      state.tickFrame = null;
    }
  }

  function startWheelTicks(angleStep, audioContext) {
    stopWheelTicks();
    let lastBoundary = Math.floor(currentWheelRotation() / angleStep);

    const monitor = () => {
      const boundary = Math.floor(currentWheelRotation() / angleStep);
      const now = performance.now();

      if (boundary !== lastBoundary && now - state.lastTickTime >= 48) {
        playWheelTick(audioContext);
        state.lastTickTime = now;
      }

      lastBoundary = boundary;
      state.tickFrame = window.requestAnimationFrame(monitor);
    };

    state.tickFrame = window.requestAnimationFrame(monitor);
  }

  function animationDuration() {
    return reducedMotionQuery.matches ? 160 : 4500;
  }

  function startSpin() {
    if (ensureCurrentWeek()) {
      renderAll();
    }

    const availableDishes = getAvailableDishes();
    if (state.spinning || availableDishes.length < 2) {
      return;
    }

    state.spinning = true;
    showFormMessage("");
    renderDishList();
    updateControls();

    const selectedIndex = secureRandomIndex(availableDishes.length);
    const selectedDish = availableDishes[selectedIndex];
    const angleStep = 360 / availableDishes.length;
    const selectedCenterOffset = (selectedIndex + 0.5) * angleStep;
    const targetRotation = (360 - selectedCenterOffset) % 360;
    const currentRotation = ((state.rotation % 360) + 360) % 360;
    const adjustment = (targetRotation - currentRotation + 360) % 360;
    const audioContext = unlockAudio();
    state.rotation += 5 * 360 + adjustment;
    elements.wheelRotor.style.transform = `rotate(${state.rotation}deg)`;

    if (reducedMotionQuery.matches) {
      if (audioContext) {
        if (audioContext.state === "running") {
          playWheelTick(audioContext);
        } else {
          audioContext
            .resume()
            .then(() => playWheelTick(audioContext))
            .catch(() => {});
        }
      }
    } else {
      startWheelTicks(angleStep, audioContext);
    }

    window.clearTimeout(state.spinTimer);
    state.spinTimer = window.setTimeout(() => {
      stopWheelTicks();
      state.spinning = false;
      updateControls();
      showResult(selectedDish);
    }, animationDuration());
  }

  function showResult(dish) {
    window.clearTimeout(state.resultTimer);
    state.currentResultDishId = dish.id;
    elements.resultDish.textContent = dish.name;
    elements.resultOverlay.hidden = false;
    elements.appShell.inert = true;
    elements.appShell.setAttribute("aria-hidden", "true");
    document.body.classList.add("has-dialog");
    state.resultOpen = true;

    requestAnimationFrame(() => {
      elements.resultOverlay.classList.add("is-visible");
    });

    window.setTimeout(
      () => {
        elements.confirmDishButton.focus();
      },
      reducedMotionQuery.matches ? 20 : 230,
    );
  }

  function confirmCurrentDish() {
    const dishId = state.currentResultDishId;
    if (!dishId) {
      closeResult();
      return;
    }

    ensureCurrentWeek();
    const dishExists = state.dishes.some((dish) => dish.id === dishId);
    if (dishExists && !isWeeklyEaten(dishId)) {
      state.weeklyEatenIds.add(dishId);
      saveWeeklyHistory();
      renderAll();
    }
    closeResult();
  }

  function closeResult({ restoreFocus = true, onClosed } = {}) {
    if (!state.resultOpen) {
      if (typeof onClosed === "function") {
        onClosed();
      }
      return;
    }

    state.resultOpen = false;
    state.currentResultDishId = null;
    elements.resultOverlay.classList.remove("is-visible");
    elements.appShell.inert = false;
    elements.appShell.removeAttribute("aria-hidden");
    document.body.classList.remove("has-dialog");

    window.clearTimeout(state.resultTimer);
    state.resultTimer = window.setTimeout(
      () => {
        elements.resultOverlay.hidden = true;
        if (restoreFocus) {
          const focusTarget = elements.spinButton.disabled
            ? elements.dishInput
            : elements.spinButton;
          focusTarget.focus();
        }
        if (typeof onClosed === "function") {
          onClosed();
        }
      },
      reducedMotionQuery.matches ? 20 : 230,
    );
  }

  function handleDialogKeydown(event) {
    if (!state.resultOpen) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      closeResult();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const focusable = [
      elements.closeResultButton,
      elements.confirmDishButton,
      elements.spinAgainButton,
    ].filter((button) => !button.disabled);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  elements.addDishForm.addEventListener("submit", handleAddDish);
  elements.dishList.addEventListener("click", handleDeleteDish);
  elements.dishList.addEventListener("click", handleRestoreDish);
  elements.deletedList.addEventListener("click", handleRestoreDeletedDish);
  elements.spinButton.addEventListener("click", startSpin);
  elements.closeResultButton.addEventListener("click", () => closeResult());
  elements.confirmDishButton.addEventListener("click", confirmCurrentDish);
  elements.spinAgainButton.addEventListener("click", () => {
    closeResult({
      restoreFocus: false,
      onClosed: startSpin,
    });
  });
  elements.resultOverlay.addEventListener("keydown", handleDialogKeydown);
  elements.resultOverlay.addEventListener("click", (event) => {
    if (event.target === elements.resultOverlay) {
      closeResult();
    }
  });
  elements.dishInput.addEventListener("input", () => {
    if (elements.dishInput.getAttribute("aria-invalid") === "true") {
      showFormMessage("");
    }
  });
  function refreshWeeklyState() {
    if (
      !document.hidden &&
      !state.spinning &&
      !state.resultOpen &&
      ensureCurrentWeek()
    ) {
      renderAll();
    }
  }

  document.addEventListener("visibilitychange", refreshWeeklyState);
  window.setInterval(refreshWeeklyState, 60_000);

  loadDishes();
  loadWeeklyHistory();
  loadDeletedDishes();
  renderAll();
})();
