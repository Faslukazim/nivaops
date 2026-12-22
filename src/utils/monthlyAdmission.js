// Only operational details belong in the general tenant record; the original
// owner/manager-only form retains the photo, blood group and medical details.
export function monthlyAdmissionPrefill(row, propertyId, today){
  const intake=row.intake||{}
  return {
    monthlyAdmissionId:row.id,
    propertyId,
    prefillName:row.full_name,
    prefillPhone:row.phone,
    joinDate:intake.admissionDate || today,
    requestedMonthlyRoom:intake.room || '',
    requestedRentDate:intake.rentDate || '',
    details:{
      Email:intake.email,
      'Permanent address':intake.address,
      'Emergency contact':row.emergency_name,
      'Emergency phone':row.emergency_phone,
      'Emergency contact company or institute':intake.emergencyInstitution,
      'Work or study':intake.occupation,
      'Company or institute':intake.institution,
      'Job title or course':intake.title,
    },
    terms:{admissionFee:'500',depositAmount:'500',
      ...(intake.rentDate?{rentDueDay:String(Math.min(Number(intake.rentDate.slice(-2)),28))}:{})}
  }
}
