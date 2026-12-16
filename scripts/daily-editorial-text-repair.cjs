"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

// Editorial synopses based on existing source descriptions.
// HOME-DESIGN 13.5.3, calendar 2026-12-10 — 2027-12-09.
// Do not replace existing nonempty translations.

const descriptions = `
tv|96346|ru|В Италии XVII века девушка узнаёт о своём предназначении среди семьи ведьм, а отец её возлюбленного преследует её по обвинению в колдовстве.
tv|3845|ru|В Милуоки 1950-х годов семья Каннингемов сталкивается с проделками Фонзи — обаятельного мотоциклиста и покорителя женских сердец.
tv|66825|en|After the death of Moses, Joshua becomes the leader of the Hebrew people. A courageous warrior of great faith, he must lead them across the Jordan River to Canaan, confronting formidable enemies on their journey to the Promised Land.
tv|156249|ru|Во время Второй мировой войны капитан немецкой подводной лодки и его неопытный экипаж патрулируют Атлантику и Средиземное море. В поисках кораблей союзников им приходится попеременно становиться охотниками и добычей.
tv|4498|ru|Автомобильная программа с обзорами, испытаниями и репортажами о самых разных машинах.
tv|73321|ru|Анимационный сериал по мотивам серии видеоигр The King of Fighters. Лучшие бойцы мира собираются на международном турнире, за которым скрывается зловещий заговор.
tv|46143|ru|В колониальной Бразилии XVIII века умная и смелая Шика да Силва добивается свободы и завоёвывает сердце богатого и влиятельного Жуана Фернандеса, бросая вызов общественным устоям.
tv|46143|en|In eighteenth-century colonial Brazil, the intelligent and daring Xica da Silva gains her freedom and wins the heart of the wealthy and powerful João Fernandes, challenging the conventions of society.
tv|6202|ru|Комедийный сериал о буднях немецкой страховой компании и её некомпетентном, саркастичном и эгоцентричном руководителе Бернде Штромберге.
tv|105590|ru|Знаменитый комик Чеспирито знакомит новое поколение детей и взрослых со своими забавными персонажами и юмористическими выступлениями.
tv|105590|en|After more than thirty years on television, Chespirito entertains a new generation of children and adults with his comic performances.
tv|5178|ru|Сон Джу и Чон Со растут вместе и поддерживают друг друга. После нового брака отца Чон Со её жизнь осложняют зависть мачехи и сводной сестры, а сводный брат Тэ Хва влюбляется в неё.
tv|36189|ru|Сатирическая комедия о съёмочной группе итальянского телесериала. За кулисами телевидения царят соперничество, компромиссы, борьба за влияние и абсурдные профессиональные ситуации.
tv|212186|ru|Рим, 1983 год. Пятнадцатилетняя Эмануэла Орланди исчезает после урока музыки, втягивая Ватикан в загадочную историю, которая остаётся неразгаданной десятилетиями.
tv|27240|ru|Документальный сериал исследует происхождение семи смертных грехов, их место в религиозном учении, связанные с ними добродетели и наказания, а также примеры из истории.
tv|18011|ru|Повседневная жизнь обитателей мексиканского многоквартирного дома полна забавных происшествий и конфликтов между соседями с совершенно разными характерами.
tv|73488|ru|Загадочный господин Пьер ежедневно посещает небольшую лавку папы Саида и рассказывает удивительные истории его детям Наде и Баширу.
tv|73488|en|Every day, the mysterious Monsieur Pierre visits Papa Said's little grocery shop and delights the shopkeeper's children, Nadia and Bachir, with extraordinary stories.
movie|620683|ru|Дона Эрминия вынуждена заново искать себя, когда её дети создают собственные семьи. Марселина ждёт ребёнка, Жулиано собирается жениться, и заботливой матери предстоит привыкнуть к новой жизни.
tv|94667|ru|Весёлая семья Дербес отправляется в совместное путешествие, знакомится с другими культурами и впервые показывает свою жизнь без прикрас.
tv|13023|ru|Комедийные приключения Красного Кузнечика — неуклюжего и пугливого героя, который благодаря находчивости и смелости приходит на помощь тем, кто его зовёт.
tv|13023|en|A comedy about the resourceful but clumsy and timid Chapulín Colorado, who rises to the occasion and helps those who call upon him.
tv|68202|ru|Ракел, выросшая в обеспеченной приёмной семье, в семнадцать лет оставляет дом и учёбу в Сан-Паулу. Её решение начать новую жизнь приводит к превращению в известную секс-работницу Бруну.
movie|203217|ru|После очередной ссоры с детьми дона Эрминия решает отдохнуть от семейных забот и отправляется к своей тёте. Там она вспоминает времена, когда дети ещё нуждались в её опеке.
tv|94626|ru|Тринадцать участниц проводят девять недель на роскошной вилле, стараясь завоевать сердце Марка, пилота гражданской авиации, который ищет любовь.
tv|72658|en|In ancient Persia, the young Jewish orphan Esther wins the heart of King Ahasuerus and becomes queen. Her courage, determination and faith allow her to influence the fate of her people.
tv|120494|ru|Десять профессиональных комиков пытаются рассмешить друг друга, не улыбнувшись самим. Первая вспышка смеха приносит предупреждение, вторая — выбывание. Победитель передаёт приз в 100 тысяч евро выбранной благотворительной организации.
tv|1651|ru|Первый анимационный сериал, основанный на комиксах Marvel о приключениях Фантастической четвёрки.
tv|168|ru|Комедия о сотрудниках вымышленного лондонского универмага Grace Brothers. Повседневные рабочие ситуации становятся поводом для шуток, недоразумений и сатиры на британскую классовую систему.
tv|2632|ru|Познавательное путешествие по человеческому организму знакомит зрителей с работой клеток, сердца, мозга, нервной системы и других органов в увлекательной и юмористической форме.
movie|38397|ru|Трое незадачливых гангстеров — Эл, Джон и Джек — узнают, что босс хочет от них избавиться. Они замышляют сдать его ФБР, но проблемы Эла с памятью ставят весь план под угрозу.
tv|2640|ru|Мотогонщик Такуя Ямасиро становится супергероем Человеком-пауком и вступает в борьбу со зловещей армией Железного Креста.
tv|32613|ru|Мультсериал о Кантинфласе, который становится участником известных историй и знакомится с выдающимися людьми, среди которых Эйнштейн и Эдисон.
tv|77396|ru|Земле угрожают инопланетные захватчики. К элитному отряду защитников присоединяется загадочный Дан Моробоси, скрывающий свою истинную сущность — могущественного героя Ультрасевена.
tv|891|ru|В XXI веке тайная организация «Международное спасение» помогает людям, оказавшимся в смертельной опасности, используя передовые технологии и машины со своей скрытой базы на острове в Тихом океане.
movie|227932|ru|Дона Эрминия становится богатой и знаменитой телеведущей, но ей всё ещё трудно принять самостоятельность своих детей. Семейные перемены осложняются приездом сестры Лусии Элены из Нью-Йорка.
tv|1482|ru|Укус радиоактивного паука превращает подростка в супергероя, обладающего необычными способностями.
tv|11466|ru|Король Артур и рыцари Круглого стола отправляются на поиски Святого Грааля. Однако трусость, глупость, жадность и неуместное рыцарство его спутников превращают легендарные приключения в череду комических ситуаций.
tv|92396|ru|История жизни колумбийской актрисы Леди Табарес, которая выросла на улице, получила главную роль в фильме и стремительно обрела известность.
tv|9152|ru|Гонщик Хироси Сиба оказывается на грани смерти, но его отец, профессор Сиба, возвращает его к жизни. Хироси становится киборгом и получает возможность сражаться с силами древнего зловещего царства.
tv|225008|ru|Бывший машинист Ван Сян пытается раскрыть загадку жестокого убийства, произошедшего осенью 1998 года в небольшом городе на севере Китая. Эта история более двадцати лет преследует его и других работников металлургического завода.
tv|1964|ru|Преуспевающие супруги Джордж и Луиза Джефферсоны переезжают из рабочего района Куинса в роскошную квартиру на Манхэттене, где начинают новую жизнь.
movie|459670|ru|Когда исчезает любимый пёс Себолиньи, мальчик придумывает план его спасения. Вместе с друзьями Моникой, Магали и Касканом он отправляется навстречу приключениям, чтобы вернуть питомца домой.
tv|5665|ru|Когда трое учеников научной академии переходят на сторону злодейской организации «Вольт», их бывшие друзья становятся командой Лайвменов. Им предстоит защищать мир и сражаться с теми, кто прежде был им близок.
tv|71673|ru|Рабыня Чу Цяо чудом выживает в жестокой игре и оказывается втянутой в борьбу за власть. Обретая навыки военного стратега, она переживает предательства и войны, стремясь положить конец рабству.
tv|215902|ru|Одинокая мать Катха отчаянно нуждается в деньгах на лечение сына. Встреча с Виааном даёт надежду на помощь, но его условия ставят её в трудное положение.
movie|372519|ru|Библейская история Моисея, который ведёт еврейский народ из египетского рабства к свободе и Земле обетованной.
tv|2132|ru|Комедийный сериал о работе и семейной жизни телевизионного сценариста Роба Петри, который постоянно попадает в забавные ситуации вместе со своими коллегами.
tv|2586|ru|Комедийные злоключения сварливого торговца старьём и его сына, которому приходится мириться с непростым характером отца.
tv|215103|ru|Сахиба и Ангад испытывают неприязнь друг к другу с первой встречи. Однако судьба связывает их браком, превращая отношения в историю любви и ненависти.
tv|106|ru|Овдовевший шериф Энди Тейлор живёт в небольшом городке Мейберри. Его будни полны забавных ситуаций, связанных с неуклюжим помощником, заботливой тётей и сообразительным сыном.
tv|971|ru|Радиостанция в Цинциннати меняет музыкальный формат на популярный рок-н-ролл. Новому программному директору Энди Трэвису и эксцентричному коллективу приходится приспосабливаться к переменам.
tv|2416|ru|Граф Даккула — утка-вампир, которая предпочитает вегетарианскую пищу. Во время его возрождения вместо крови случайно использовали кетчуп, и теперь он совершенно не похож на своих предков.
tv|153205|ru|После неудачных отношений Линь Нуаньнуань посвящает себя карьере. Её друг детства Ши Гуан поддерживает её мечту, но тоже должен найти собственный путь. Вместе с друзьями они ищут любовь, своё призвание и силы двигаться дальше.
tv|19053|ru|Приключения щенка Оги и его отца — персонажей мультфильмов студии Hanna-Barbera, впервые появившихся в шоу Квик Дро Макгроу.
tv|22172|ru|Супергерой Атомный Муравей принимает сигналы бедствия и спешит на помощь, противостоя забавным злодеям. В других историях появляются озорной пёс и комичное семейство медведей.
tv|4232|ru|На улицах Нью-Йорка обаятельный и хитрый кот вместе со своими друзьями придумывает способы разбогатеть и устраивает проделки, постоянно сталкиваясь с полицейским Дибблом.
tv|936|ru|Супермен, Чудо-женщина, Аквамен, Бэтмен и Робин объединяются с юными помощниками Венди и Марвином и их собакой, чтобы защищать справедливость и помогать невинным.
tv|81146|ru|Росарио выросла в бедном районе и оказалась в преступном мире. Пока врачи пытаются спасти её после нападения, влюблённый в неё архитектор Антонио вспоминает историю их знакомства и её непростой судьбы.
tv|114772|ru|Новые приключения Розовой пантеры чередуются с комическими историями о неуклюжем журавле.
tv|30773|ru|Медведь Йоги мечтает похищать корзинки с едой у туристов парка Джеллистоун и постоянно перехитрять смотрителя Смита. Его маленький друг Бу-Бу старается уберечь его от неприятностей.
tv|985|ru|Одиннадцать эксцентричных гонщиков соревнуются на необычных автомобилях. Дик Дастардли и его пёс Маттли пытаются победить с помощью хитростей, но их уловки неизменно оборачиваются против них.
tv|41597|ru|История преступной группировки, стремившейся подчинить себе Рим с 1977 по 1992 год. Любовь, дружба, соперничество и предательства переплетаются в судьбах героев, вдохновлённых реальной историей банды Мальяна.
tv|1069|ru|Шегги, Скуби-Ду и их друзья случайно освобождают тринадцать призраков из волшебного сундука. Теперь им предстоит путешествовать по миру и вернуть всех беглецов обратно.
tv|1068|ru|Команда Скуби-Ду расследует новые загадочные происшествия вместе со знаменитыми гостями и известными вымышленными персонажами. На этот раз некоторые тайны связаны с настоящими сверхъестественными существами.
`.trim().split("\n").map(line => {
    const [type, id, language, overview] = line.split("|");

    assert.ok(["movie", "tv"].includes(type));
    assert.ok(["ru", "en"].includes(language));
    assert.ok(overview?.trim());

    return {
        type,
        id: Number(id),
        language,
        overview
    };
});

const titleCorrections = [
    {
        type: "movie",
        id: 15774,
        before: "Возвращение на Родину(hind)",
        after: "Возвращение на Родину"
    },
    {
        type: "tv",
        id: 73321,
        before: "ороль бойцов: Судьба",
        after: "Король бойцов: Судьба"
    }
];

function apply(data) {
    const changes = [];

    const index = new Map();

    for (const day of data.entries) {
        for (const type of ["movie", "tv"]) {
            const row = day[type];
            const key = `${type}:${row.id}`;
            assert.ok(!index.has(key), key);
            index.set(key, row);
        }
    }

    for (const patch of descriptions) {

        const row = index.get(
            `${patch.type}:${patch.id}`
        );

        if (!row) continue;

        const translations =
            row.translations.translations;

        const matches = translations.filter(
            t => t.iso_639_1 === patch.language
        );

        if (matches.some(
            t => t.data?.overview?.trim()
        )) continue;

        const country = patch.language === "ru"
            ? "RU" : "US";

        let translation = matches.find(
            t => t.iso_3166_1 === country
        ) || matches[0];

        if (!translation) {
            translation = {
                iso_639_1: patch.language,
                iso_3166_1: country,
                data: {}
            };

            translations.push(translation);
        }

        translation.data ||= {};
        translation.data.overview = patch.overview;

        if (
            patch.language === "ru" &&
            !String(row.overview || "").trim()
        ) {
            row.overview = patch.overview;
        }

        changes.push({
            type: patch.type,
            id: patch.id,
            field: "overview",
            language: patch.language
        });
    }

    for (const patch of titleCorrections) {

        const row = index.get(
            `${patch.type}:${patch.id}`
        );

        if (!row) continue;

        let changed = false;

        if (row.title === patch.before) {
            row.title = patch.after;
            changed = true;
        }

        for (const t of row.translations.translations) {

            if (
                t.iso_639_1 === "ru" &&
                t.data?.title === patch.before
            ) {
                t.data.title = patch.after;
                changed = true;
            }
        }

        if (changed) {
            changes.push({
                type: patch.type,
                id: patch.id,
                field: "title",
                language: "ru"
            });
        }
    }

    return changes;
}

function readRuntime(filename) {

    const source = fs.readFileSync(filename, "utf8");

    const match = source.match(
        /^  const data=(\{.*\});$/m
    );

    assert.ok(match, "Unknown runtime data format");

    return {
        source,
        match,
        data: JSON.parse(match[1])
    };
}

function applyRuntime(filename, strict = false) {

    const {source, match, data} =
        readRuntime(filename);

    const before = JSON.parse(JSON.stringify(data));
    const changes = apply(data);

    if (strict) {
        assert.equal(data.entries.length, 365);

        assert.equal(
            changes.filter(
                x => x.field === "overview" &&
                     x.language === "ru"
            ).length, 59
        );

        assert.equal(
            changes.filter(
                x => x.field === "overview" &&
                     x.language === "en"
            ).length, 6
        );

        assert.equal(
            changes.filter(
                x => x.field === "title"
            ).length, 2
        );
    }

    // Only the intended text fields may change.

    const changedKeys = new Set(
        changes.map(
            x => `${x.type}:${x.id}`
        )
    );

    let inspected = 0;

    for (let i = 0; i < before.entries.length; i++) {

        const oldDay = before.entries[i];
        const newDay = data.entries[i];

        assert.equal(oldDay.date, newDay.date);

        for (const type of ["movie", "tv"]) {

            const oldRow = oldDay[type];
            const newRow = newDay[type];

            const key = `${type}:${oldRow.id}`;

            if (!changedKeys.has(key)) {
                assert.deepEqual(newRow, oldRow);
            }

            const omitText = row => {
                const {
                    title,
                    overview,
                    translations,
                    ...identity
                } = row;

                return identity;
            };

            assert.deepEqual(
                omitText(oldRow),
                omitText(newRow),
                key
            );

            for (
                const oldTranslation of
                oldRow.translations.translations
            ) {

                const current =
                    newRow.translations.translations.find(
                        t => t.iso_639_1 ===
                             oldTranslation.iso_639_1 &&
                             t.iso_3166_1 ===
                             oldTranslation.iso_3166_1
                    );

                assert.ok(current, key);

                for (
                    const [field, value] of
                    Object.entries(oldTranslation.data)
                ) {

                    if (!String(value || "").trim()) {
                        continue;
                    }

                    const titlePatch =
                        titleCorrections.find(p =>
                            p.type === type &&
                            p.id === oldRow.id &&
                            field === "title" &&
                            oldTranslation.iso_639_1 ===
                                "ru" &&
                            value === p.before
                        );

                    assert.equal(
                        current.data[field],
                        titlePatch
                            ? titlePatch.after
                            : value,
                        key + ":" + field
                    );
                }
            }

            inspected++;
        }
    }

    assert.deepEqual(
        {...before, entries: null},
        {...data, entries: null}
    );

    const updated = source.replace(
        match[0],
        () => "  const data=" +
              JSON.stringify(data) + ";"
    );

    assert.deepEqual(apply(data), []);

    fs.writeFileSync(filename, updated);

    return {changes, inspected};
}

module.exports = {
    descriptions,
    titleCorrections,
    apply,
    applyRuntime
};

if (require.main === module) {

    assert.ok(process.argv[2]);

    const result = applyRuntime(
        process.argv[2],
        process.argv.includes("--strict")
    );

    for (const change of result.changes) {
        console.log(
            "REPAIRED:",
            change.type,
            change.id,
            change.language,
            change.field
        );
    }

    console.log(
        "IDENTITIES_PRESERVED:", result.inspected
    );

    console.log(
        "TEXT_FIELDS_REPAIRED:",
        result.changes.length
    );

    console.log("IDEMPOTENCE: PASS");
}
