const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(process.env.DB||'data.db'),days=+process.argv[2]||30;
const code=require('crypto').randomBytes(8).toString('hex');
db.prepare('INSERT INTO codes VALUES(?,?)').run(code,Date.now()+days*864e5);
console.log(code,days+' يومًا');
