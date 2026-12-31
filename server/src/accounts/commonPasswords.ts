// The passwords that everyone tries first, in small letters. A new password can't be one of
// them, nor one of them with only numbers or signs behind it.

const words = `
password passwort passw0rd p@ssword p@ssw0rd pass1234 passpass mypassword newpassword changeme letmein letmeinnow
welcome welcomehome iloveyou iloveyou1 loveyou lovely princess sunshine football baseball basketball cricket
superman batman spiderman ironman starwars pokemon pikachu charizard dragon dragonball monkey master shadow
michael jennifer jordan jessica daniel charlie ashley andrew hannah thomas george computer internet samsung
google facebook instagram whatsapp youtube android iphone microsoft windows minecraft fortnite roblox
qwerty qwertyui qwertyuiop qwerty123 asdfgh asdfghjk asdfghjkl zxcvbn zxcvbnm 1q2w3e4r 1q2w3e4r5t 1qaz2wsx qazwsx
qazwsxedc q1w2e3r4 q1w2e3r4t5 zaq12wsx abcdef abcdefg abcdefgh abcd abc123 abcd1234 a1b2c3d4 aa123456 1234qwer
12345678 123456789 1234567890 0123456789 9876543210 987654321 87654321 11223344 12341234 12344321 123123123
123321123 112233445566 147258369 159753456 789456123 741852963 1234567a 123456ab 12345678a a12345678 a123456789
11112222 12121212 10203040 13579246 24681012 20002000 19901990 00001234
administrator admin admin123 rootroot guest guestguest testtest test1234 testing user username secret secret123
trustno1 whatever freedom killer hunter hunter2 access login loginlogin
india india123 bharat mumbai delhi krishna shivam rahul priya sachin dhoni virat kohli ganesh jaimatadi
anime animedraft anime123 naruto narutouzumaki uzumaki sasuke sasukeuchiha uchiha itachi itachiuchiha kakashi hokage
konoha hinata sakura madara luffy monkeydluffy onepiece zoro roronoazoro nami sanji ichigo bleach goku songoku
vegeta gohan kamehameha saitama onepunchman levi leviackerman eren erenyeager mikasa attackontitan deathnote
lightyagami lawliet gojo gojosatoru satorugojo sukuna itadori jujutsukaisen tanjiro nezuko demonslayer
kimetsunoyaiba zenitsu inosuke killua gonfreecss hunterxhunter hisoka edwardelric fullmetal myheroacademia
deku midoriya bakugo allmight haikyu vagabond trigun monster sungjinwoo sololeveling
`;

export const commonPasswords: ReadonlySet<string> = new Set(words.split(/\s+/).filter(Boolean));
