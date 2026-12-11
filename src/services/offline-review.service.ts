import prisma from '../lib/prisma';

export async function listOfflineConflicts(eventId:string,userId:string,limit=50,cursor?:string) {
  const event=await prisma.event.findUnique({where:{id:eventId},select:{organizerId:true}});
  const staff=await prisma.eventStaff.findUnique({where:{eventId_userId:{eventId,userId}}});
  if(!event || (event.organizerId!==userId && !(staff?.status==='active' && ['admin','supervisor'].includes(staff.role)))) {
    throw Object.assign(new Error('Offline review access denied'),{statusCode:403});
  }
  const rows=await prisma.offlineScanReceipt.findMany({
    where:{manifest:{device:{staff:{eventId}}},outcome:{in:['conflict','review']}},
    orderBy:{id:'asc'},take:Math.min(100,Math.max(1,limit))+1,
    ...(cursor?{cursor:{id:cursor},skip:1}:{}),
    select:{id:true,manifestId:true,clientScanId:true,ticketId:true,capturedAt:true,receivedAt:true,outcome:true,reason:true,review:true,manifest:{select:{deviceId:true,device:{select:{staffId:true}}}}}
  });
  const size=Math.min(100,Math.max(1,limit));
  const items=rows.slice(0,size);
  return {items,nextCursor:rows.length>size?items[items.length-1].id:null};
}

export async function resolveOfflineConflict(eventId:string,userId:string,receiptId:string,decision:'acknowledged'|'escalated'|'denied',notes:string) {
  if(!['acknowledged','escalated','denied'].includes(decision) || notes.trim().length<5 || notes.length>1000) throw Object.assign(new Error('Invalid review'),{statusCode:400});
  return prisma.$transaction(async tx=>{
    const event=await tx.event.findUnique({where:{id:eventId},select:{organizerId:true}});
    const staff=await tx.eventStaff.findUnique({where:{eventId_userId:{eventId,userId}}});
    if(!event || (event.organizerId!==userId && !(staff?.status==='active' && ['admin','supervisor'].includes(staff.role)))) throw Object.assign(new Error('Offline review access denied'),{statusCode:403});
    const receipt=await tx.offlineScanReceipt.findFirst({where:{id:receiptId,manifest:{device:{staff:{eventId}}},outcome:{in:['conflict','review']}},include:{review:true}});
    if(!receipt)throw Object.assign(new Error('Conflict not found'),{statusCode:404});
    if(receipt.review)throw Object.assign(new Error('Conflict already reviewed'),{statusCode:409});
    return tx.offlineConflictReview.create({data:{receiptId,reviewerId:userId,decision,notes:notes.trim()}});
  },{isolationLevel:'Serializable'});
}
