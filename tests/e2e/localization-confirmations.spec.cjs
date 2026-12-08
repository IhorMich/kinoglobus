
"use strict";

const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const sandbox={window:{}};
vm.createContext(sandbox);

vm.runInContext(
    fs.readFileSync(
        path.resolve(__dirname,"../../interface-en.js"),
        "utf8"
    ),
    sandbox
);

const dictionary=sandbox.window.KGInterfaceDictionaries.en;

const contracts=[
    {
        kind:"watched",
        heading:"Снять отметку «Просмотрено»?",
        confirm:"Снять отметку"
    },
    {
        kind:"bookmark",
        heading:"Убрать из закладок?",
        confirm:"Убрать"
    },
    {
        kind:"note",
        heading:"Удалить заметку?",
        confirm:"Удалить"
    },
    {
        kind:"follow",
        heading:"Перестать следить?",
        confirm:"Перестать следить"
    }
];

const TITLE='Русское название <b>Тест</b> & "Кино"';

function expected(locale,key){
    if(locale==="ru")return key;

    expect(Object.hasOwn(dictionary,key),
        "Missing translation: "+key).toBe(true);

    const value=dictionary[key];

    expect(typeof value).toBe("string");
    expect(value.trim()).not.toBe("");
    expect(value).not.toMatch(/[А-Яа-яЁё]/);

    return value;
}

for(const locale of ["ru","en"]){
    test(`Shared confirmation localization ${locale}`,
        async({page,context})=>{

        test.setTimeout(90000);

        const errors=[];

        page.on("pageerror",
            error=>errors.push(error.message)
        );

        await installHttpMock(context);

        await page.addInitScript(
            ({origin,locale})=>{
                if(location.origin!==origin)return;

                localStorage.setItem(
                    "kgInterfaceLanguage",
                    JSON.stringify(locale)
                );

                localStorage.setItem(
                    "kgGlobeQuality","economy"
                );

                localStorage.setItem(
                    "tmdbKey",
                    JSON.stringify("moven-test-key")
                );
            },
            {origin:LOCAL_ORIGIN,locale}
        );

        const response=await page.goto("/",{
            waitUntil:"domcontentloaded"
        });

        expect(response.status()).toBe(200);

        await expect(page.locator("#kg-launch-splash"))
            .toHaveCount(0,{timeout:15000});

        await expect(page.locator("html"))
            .toHaveAttribute("lang",locale);

        const opener=page.locator(
            "body > header [data-kg-search-open]:visible"
        ).first();

        await expect(opener).toBeVisible();

        const dialog=page.locator(
            "dialog.kg-confirm-dialog[open]"
        );

        await page.evaluate(()=>{
            window.__movenConfirmationResult=null;
            window.__movenSettingsCalls=0;
        });

        let interactions=0;

        async function open(contract,settings=false){
            await opener.focus();
            await expect(opener).toBeFocused();

            await page.evaluate(
                ({kind,title,settings})=>{
                    window.__movenConfirmationResult=null;

                    const options={kind,title};

                    if(settings){
                        options.onSettings=()=>{
                            window.__movenSettingsCalls++;
                        };
                    }

                    window.KGConfirmRemoval(options)
                        .then(result=>{
                            window.__movenConfirmationResult=result;
                        });
                },
                {kind:contract.kind,title:TITLE,settings}
            );

            await expect(dialog).toHaveCount(1);

            await expect(dialog.getByRole("heading"))
                .toHaveText(expected(locale,contract.heading));

            await expect(dialog).toHaveAccessibleName(
                expected(locale,contract.heading)
            );

            await expect(dialog.locator("[data-removal-confirm]"))
                .toHaveText(expected(locale,contract.confirm));

            await expect(dialog.locator("[data-removal-cancel]"))
                .toHaveText(expected(locale,"Отмена"));

            await expect(dialog.locator("p"))
                .toHaveText(TITLE);

            await expect(dialog.locator("p b"))
                .toHaveCount(0);

            expect(await dialog.getAttribute(
                "data-kg-destructive"
            )).toBe(contract.kind==="note"?"true":null);

            await expect(dialog.locator(
                "[data-removal-settings]"
            )).toHaveCount(settings?1:0);

            if(settings){
                await expect(dialog.locator(
                    "[data-removal-settings]"
                )).toHaveText(expected(locale,"Настройки"));
            }

            // Opening a second confirmation must not
            // replace the already active dialog.
            const duplicate=await page.evaluate(()=>
                window.KGConfirmRemoval({
                    kind:"note",title:"Duplicate"
                })
            );

            expect(duplicate).toBe(false);

            await expect(dialog).toHaveCount(1);

            await expect(dialog.locator("p"))
                .toHaveText(TITLE);
        }

        async function finish(approved){
            await expect(page.locator(
                "dialog.kg-confirm-dialog"
            )).toHaveCount(0);

            await expect.poll(()=>page.evaluate(
                ()=>window.__movenConfirmationResult
            )).toBe(approved);

            await expect(opener).toBeFocused();

            interactions++;
        }

        for(const contract of contracts){
            await open(contract);

            await dialog.locator(
                "[data-removal-cancel]"
            ).click();

            await finish(false);

            await open(contract);

            await dialog.locator(
                "[data-removal-confirm]"
            ).click();

            await finish(true);

            await open(contract);

            await page.keyboard.press("Escape");

            await finish(false);

            console.log("CONFIRMATION_KIND_PASS:",
                JSON.stringify({
                    locale,
                    kind:contract.kind,
                    heading:expected(locale,contract.heading),
                    confirm:expected(locale,contract.confirm),
                    cancel:expected(locale,"Отмена"),
                    interactions:3
                })
            );
        }

        await open(contracts[0]);
        const closing=await page.evaluate(()=>{
            const handled=window.KGHandleBack();
            window.__movenClosingConfirmationResult=null;
            window.KGConfirmRemoval({kind:"note",title:"While closing"})
                .then(result=>{window.__movenClosingConfirmationResult=result;});
            return {handled,openCount:document.querySelectorAll("dialog.kg-confirm-dialog[open]").length};
        });
        expect(closing).toEqual({handled:true,openCount:0});
        await finish(false);
        await expect.poll(()=>page.evaluate(
            ()=>window.__movenClosingConfirmationResult
        )).toBe(false);

        await open(
            contracts.find(c=>c.kind==="follow"),
            true
        );

        await dialog.locator(
            "[data-removal-settings]"
        ).click();

        await finish(false);

        expect(await page.evaluate(
            ()=>window.__movenSettingsCalls
        )).toBe(1);

        expect(interactions).toBe(14);

        await expect(page.locator("html"))
            .toHaveAttribute("lang",locale);

        expect(errors).toEqual([]);

        console.log("PASS: Settings callback");
        console.log("PASS: Duplicate dialog protection");
        console.log("PASS: Original title and HTML escaping");
        console.log("PASS: Focus restored after every action");
        console.log("CONFIRMATION_INTERACTIONS:",interactions);
        console.log("PAGE_ERRORS:",JSON.stringify(errors));
    });
}
