const {send,guard}=require('../lib/auth');
const store=require('../lib/data-store');
const {sendInvitationEmail}=require('../lib/invitation-email');
module.exports=async function(req,res){
  if(!await guard(req,res,req.method==='GET'?'GET':'POST',{admin:true}))return;
  try{
    if(req.method==='GET'){
      const params=new URL(req.url,'http://server.invalid').searchParams,page=Number(params.get('page')||1);
      if(!Number.isInteger(page)||page<1||page>10000)return send(res,400,{error:'Invalid page.'});
      const view=params.get('view')||'overview';
      if(view==='actual-billing'){
        // Keep the production organization billing secret out of local/dev admin accounts.
        if(req.account.environment!=='production')return send(res,200,{data:{status:'not_configured'}});
        const days=Number(params.get('days')||7);
        if(![1,7,30].includes(days))return send(res,400,{error:'Invalid billing period.'});
        return send(res,200,{data:await require('../lib/actual-billing').actualBilling(days)});
      }
      if(view==='user'||view==='project')return send(res,200,{
        environment:req.account.environment,data:await store.adminDetail(req.account,view,params.get('id'))
      });
      return send(res,200,{environment:req.account.environment,data:await store.adminList(req.account,view,page)});
    }
    const body=req.body||{};
    if(body.action==='invite'){
      const result=await store.createInvitation(req.account,body);
      // The plaintext token is returned once; only its SHA-256 digest is stored.
      // Failed delivery must not lose the valid invitation link or invite the admin to retry blindly.
      const delivery=await sendInvitationEmail({
        email:result.invitation.email,
        label:result.invitation.label,
        token:result.token,
        id:result.invitation.id,
        origin:process.env.MOSAIC_APP_ORIGIN||req.headers.origin
      });
      return send(res,201,{...result,delivery});
    }
    if(body.action==='revoke')return send(res,200,await store.revokeInvitation(req.account,body.id));
    if(body.action==='reset')return send(res,200,await store.reset(req.account));
    return send(res,400,{error:'Unknown admin action.'});
  }catch(error){return send(res,error.status||503,{error:error.status?error.message:'Admin data is unavailable.',code:error.code})}
};
